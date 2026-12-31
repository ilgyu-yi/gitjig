"""Drive the managed terminal and check the selected conversation before each action."""
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import sqlite3
import struct
import subprocess
import sys
import termios
import time


def conversation_ready(config, step):
    checks = ('waitSelected', 'waitSecond', 'waitParent', 'assertParent', 'waitIdle', 'assertDraft')
    if not any(key in step for key in checks):
        return True

    uri = Path(config['database']).resolve().as_uri() + '?mode=ro'
    with closing(sqlite3.connect(uri, uri=True)) as db:
        selected, second = db.execute('SELECT selected, second FROM interaction_view').fetchone()
        if step.get('waitSelected', selected) != selected or step.get('waitSecond', second) != second:
            return False
        if 'waitParent' in step or 'assertParent' in step:
            relation = db.execute('SELECT parent FROM conversation_relations WHERE child=?', (selected,)).fetchone()
            if 'waitParent' in step and relation != (step['waitParent'],):
                return False
            if 'assertParent' in step:
                assert relation == (step['assertParent'],), 'Wrong selected child relation'
        if step.get('waitIdle'):
            row = db.execute('SELECT resource FROM conversation_state WHERE conversation=?', (selected,)).fetchone()
            if not row or row[0] != 'IDLE':
                return False
        if 'assertDraft' in step:
            draft = db.execute('SELECT draft FROM conversation_views WHERE conversation=?', (selected,)).fetchone()
            assert draft == (step['assertDraft'],), 'Selected draft changed'
            count = db.execute('SELECT COUNT(*) FROM conversation_inputs').fetchone()[0]
            assert count == step.get('expectedInputs', config.get('expectedInputs', 0)), 'Unexpected queued input'
            assert step.get('expectedSelected', selected) == selected, 'Unexpected input target'
            if 'expectedChoice' in step:
                row = db.execute('SELECT data FROM conversation_state WHERE conversation=?', (selected,)).fetchone()
                choice = json.loads(row[0])['modelChoice']
                for key, value in step['expectedChoice'].items():
                    assert choice.get(key) == value, 'Cancel changed model choice'
    return True


def probe_peer(config, deadline):
    peer = subprocess.Popen(
        config['peerCommand'], env=config['env'], stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, close_fds=True,
    )
    try:
        remaining = min(config.get('peerTimeoutSeconds', 5), deadline - time.monotonic())
        out, err = peer.communicate(timeout=max(0, remaining))
    except BaseException:
        peer.kill()
        peer.wait()
        raise
    Path(config['peerFile']).write_text(json.dumps({
        'pid': peer.pid, 'code': peer.returncode, 'stdout': out.decode(), 'stderr': err.decode(),
    }))
    assert peer.returncode == 2 and b'OWNER_BUSY' in err, 'Same-home peer was not refused by original owner'


def send_action(config, step, master, process, secret, deadline):
    if 'assertStored' in step:
        file = Path(config['authFile'])
        auth = json.loads(file.read_text()) if file.exists() else {}
        current = auth.get(step.get('provider', 'openai'))
        if step['assertStored']:
            assert current and current.get('key') == secret, 'Intended credential missing'
        else:
            assert current is None, 'Cancelled or removed credential unexpectedly stored'
    if step.get('probePeer'):
        probe_peer(config, deadline)
    if 'keybindings' in step:
        file = Path(config['keybindingsFile'])
        file.write_text(json.dumps(step['keybindings']))
        file.chmod(0o600)
    if step.get('terminate'):
        process.terminate()
    if step.get('sendSecret'):
        data = secret.encode()
    elif 'keys' in step:
        data = bytes.fromhex(step['keys'])
    else:
        data = step['send'].encode()
    os.write(master, data)


def read_chunk(master, output):
    chunk = os.read(master, 65536)
    output.extend(chunk)
    if len(output) > 2 * 1024 * 1024:
        raise RuntimeError('Output cap')
    return chunk


def drive(config, master, slave):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 36, 140, 0, 0))
    mask = termios.ICANON | termios.ECHO | termios.ISIG
    original = termios.tcgetattr(slave)[3] & mask
    secret = Path(config['secretFile']).read_text() if config.get('secretFile') else config.get('secret')
    steps = config['steps']
    output, pending = bytearray(), bytearray()
    offsets = []
    failure = None
    process = subprocess.Popen(config['command'], stdin=slave, stdout=slave, stderr=slave, env=config['env'])
    started = time.monotonic()
    deadline = started + config.get('timeoutSeconds', 10)
    try:
        if config.get('pidFile'):
            Path(config['pidFile']).write_text(str(process.pid))
        while process.poll() is None:
            remaining = deadline - time.monotonic()
            stage = len(offsets)
            if remaining <= 0:
                if stage < len(steps):
                    raise TimeoutError(f'Waiting for terminal step {stage + 1} of {len(steps)}')
                raise TimeoutError(f'Waiting for exit after {stage} terminal steps')
            if select.select([master], [], [], min(.02, remaining))[0]:
                chunk = read_chunk(master, output)
                if not chunk:
                    break
                pending.extend(chunk)
            if stage < len(steps):
                step = steps[stage]
                if step['wait'].encode() in pending and conversation_ready(config, step):
                    send_action(config, step, master, process, secret, deadline)
                    offsets.append(len(output))
                    pending.clear()
        process.wait(timeout=max(0, deadline - time.monotonic()))
        # The terminal can exit while the driver is waiting for a peer or reading state.
        while select.select([master], [], [], 0)[0] and read_chunk(master, output):
            pass
        return {
            'exitCode': process.returncode, 'stages': len(offsets),
            'terminalRestored': termios.tcgetattr(slave)[3] & mask == original,
            'alternateEntered': b'\x1b[?1049h' in output,
            'alternateExited': b'\x1b[?1049l' in output,
        }
    except BaseException as error:
        failure = type(error).__name__ + ': ' + str(error)
        raise
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        Path(config['output']).write_bytes(output)
        Path(config['output'] + '.progress.json').write_text(json.dumps({
            'stage': len(offsets), 'expectedStages': len(steps), 'actionOutputOffsets': offsets,
            'error': failure, 'exitCode': process.returncode, 'elapsedSeconds': time.monotonic() - started,
        }))


if __name__ == '__main__':
    config = json.loads(Path(sys.argv[1]).read_text())
    master, slave = pty.openpty()
    try:
        print(json.dumps(drive(config, master, slave)))
    finally:
        os.close(master)
        os.close(slave)
