"""Run a terminal conversation and time each response from its own submission."""
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import pty
import resource
import select
import sqlite3
import struct
import subprocess
import sys
import termios
import time


def settled(config):
    uri = Path(config['database']).resolve().as_uri() + '?mode=ro'
    with closing(sqlite3.connect(uri, uri=True)) as db:
        row = db.execute(
            'SELECT resource FROM conversation_state WHERE conversation=?', (config['conversationId'],),
        ).fetchone()
        return row == ('IDLE',)


def read_chunk(master, output):
    chunk = os.read(master, 65536)
    if not chunk:
        return False
    output.extend(chunk)
    if len(output) > 2 * 1024 * 1024:
        raise RuntimeError('PTY output cap')
    return True


def drive(config, master, slave):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 32, 120, 0, 0))
    mask = termios.ICANON | termios.ECHO | termios.ISIG
    original = termios.tcgetattr(slave)[3] & mask
    env = {
        **os.environ, 'TMPDIR': config['artifacts'], 'TERM': 'xterm-256color',
        'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8',
    }
    ready = ('Ctrl+' + config.get('commandKey', 'ctrl+g')[-1].upper() + ' commands').encode()
    message = config['input'].encode() + b'\r'
    markers = [m.encode() for m in config.get('markers', [config['marker']])]
    output = bytearray()
    responses = []
    pending_idle = left = False
    startup_ms = None
    process = subprocess.Popen(config['command'], stdin=slave, stdout=slave, stderr=slave, env=env)
    started = time.monotonic()
    deadline = started + config.get('timeoutSeconds', 20)

    def submit():
        offset, timestamp = len(output), time.monotonic()
        os.write(master, message)
        return offset, timestamp

    try:
        while process.poll() is None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                if startup_ms is None:
                    raise TimeoutError('Waiting for conversation startup')
                if left:
                    raise TimeoutError('Waiting for conversation exit')
                if pending_idle:
                    raise TimeoutError(f'Waiting for turn {len(responses)} to settle')
                raise TimeoutError(f'Waiting for response {len(responses) + 1}')
            if select.select([master], [], [], min(.025, remaining))[0]:
                if not read_chunk(master, output):
                    break
                if startup_ms is None and ready in output:
                    offset, submitted = submit()
                    startup_ms = round((submitted - started) * 1000, 3)
                if startup_ms is not None and not left and not pending_idle:
                    # A marker in a previous screen cannot acknowledge a new turn.
                    if output.find(markers[len(responses)], offset) != -1:
                        responses.append(round((time.monotonic() - submitted) * 1000, 3))
                        if config.get('waitForSettlement'):
                            pending_idle = True
                        else:
                            os.write(master, b'\x04')
                            left = True
            if pending_idle and output.find(b'Response complete', offset) != -1 and settled(config):
                pending_idle = False
                if len(responses) < len(markers):
                    offset, submitted = submit()
                else:
                    os.write(master, b'\x04')
                    left = True

        process.wait(timeout=max(0, deadline - time.monotonic()))
        while select.select([master], [], [], .02)[0] and read_chunk(master, output):
            pass
        peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        return {
            'exitCode': process.returncode, 'sent': startup_ms is not None, 'left': left,
            'terminalRestored': termios.tcgetattr(slave)[3] & mask == original,
            'alternateScreenEntered': b'\x1b[?1049h' in output,
            'alternateScreenExited': b'\x1b[?1049l' in output,
            'outputBytes': len(output), 'elapsedMs': round((time.monotonic() - started) * 1000),
            'startupMs': startup_ms, 'turnResponseMs': responses,
            'childMaxRssBytes': peak if sys.platform == 'darwin' else peak * 1024,
            'humanImeAcceptance': False,
        }
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        Path(config['output']).write_bytes(output)


if __name__ == '__main__':
    config = json.loads(Path(sys.argv[1]).read_text())
    master, slave = pty.openpty()
    try:
        print(json.dumps(drive(config, master, slave)))
    finally:
        os.close(master)
        os.close(slave)
