"""Drive a real terminal and retain observations, input offsets and shutdown evidence."""

import fcntl
import hashlib
import json
import os
import pty
import select
import signal
import sqlite3
import struct
import subprocess
import sys
import termios
import time
from contextlib import closing
from pathlib import Path


OUTPUT_LIMIT = 2 * 1024 * 1024


def resize(slave, rows, columns):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', rows, columns, 0, 0))


def readonly(cfg):
    return closing(sqlite3.connect('file:' + cfg['database'] + '?mode=ro', uri=True))


def frame_ready(cfg, expected, stage):
    try:
        frame = json.loads(Path(cfg['observation']).read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return False

    rows = frame.get('frame', [])
    text = '\n'.join(rows)
    if not all(value in text for value in expected.get('contains', [])):
        return False
    if any(value in text for value in expected.get('excludes', [])):
        return False
    if 'rows' in expected and len(rows) != expected['rows']:
        return False
    for key, value in expected.items():
        if key not in ('contains', 'excludes', 'rows') and frame.get(key) != value:
            return False
    Path(cfg['output'] + '.frame-' + str(stage) + '.json').write_text(json.dumps(frame))
    return True


def ready(cfg, step, stage):
    if 'frame' in step and not frame_ready(cfg, step['frame'], stage):
        return False
    if step.get('queries'):
        with readonly(cfg) as db:
            for check in step['queries']:
                rows = db.execute(check['sql'], check.get('params', [])).fetchall()
                if [list(row) for row in rows] != check['rows']:
                    return False
    for check in step.get('waitFiles', []):
        path = Path(check['path'])
        if not path.is_file() or path.read_text() != check['value']:
            return False
    return True


def prepare_step(cfg, step):
    if step.get('nativeUnchanged'):
        digest = hashlib.sha256(Path(cfg['nativeFile']).read_bytes()).hexdigest()
        assert digest == cfg['nativeSHA256'], 'Source history changed'
    for check in step.get('textFiles', []):
        assert Path(check['path']).read_text() == check['value'], 'Unexpected controlled action count'

    # Controlled stale-source injection in this private fixture only.
    for change in step.get('replaceTextFiles', []):
        path = Path(change['path'])
        assert path.read_text() == change['before'], 'Fixture source changed before the displayed action'
        path.write_text(change['after'])
    if 'releaseFile' in step:
        Path(step['releaseFile']).write_text('release')
    if 'mutations' in step:
        with closing(sqlite3.connect(cfg['database'])) as db:
            for mutation in step['mutations']:
                db.execute(mutation['sql'], mutation.get('params', []))
            db.commit()


def check_state(cfg, step):
    if 'assertStored' in step:
        auth = Path(cfg['authFile'])
        entries = json.loads(auth.read_text()) if auth.exists() else {}
        current = entries.get(step.get('provider', 'openai'))
        if step['assertStored']:
            assert current and current.get('key') == cfg['secret'], 'Intended credential missing'
        else:
            assert current is None, 'Cancelled/removed credential unexpectedly stored'

    if 'assertDraft' in step:
        with readonly(cfg) as db:
            draft = db.execute(
                'SELECT draft FROM conversation_views JOIN interaction_view ON conversation=selected'
            ).fetchone()[0]
            assert draft == step['assertDraft'], 'Exact selected setup draft not preserved'
            count = db.execute('SELECT COUNT(*) FROM conversation_inputs').fetchone()[0]
            assert count == step.get('expectedInputs', cfg.get('expectedInputs', 0)), 'Unexpected queued input'
            if 'expectedSelected' in step:
                selected = db.execute('SELECT selected FROM interaction_view').fetchone()[0]
                assert selected == step['expectedSelected'], 'Unexpected input target'
            if 'expectedChoice' in step:
                data = db.execute(
                    'SELECT data FROM conversation_state JOIN interaction_view ON conversation=selected'
                ).fetchone()[0]
                choice = json.loads(data)['modelChoice']
                for key, value in step['expectedChoice'].items():
                    assert choice.get(key) == value, 'Cancel changed model choice'


def send_input(cfg, step, child, master, slave):
    if 'keybindings' in step:
        path = Path(cfg['keybindingsFile'])
        path.write_text(json.dumps(step['keybindings']))
        path.chmod(0o600)
    if step.get('terminate'):
        child.terminate()
    if 'resize' in step:
        rows, columns = step['resize']['rows'], step['resize']['columns']
        if not (type(rows) is int and type(columns) is int and 10 <= rows <= 200 and 20 <= columns <= 500):
            raise ValueError('PTY resize exceeds bounded test dimensions')
        resize(slave, rows, columns)
        os.kill(child.pid, signal.SIGWINCH)
    os.write(master, bytes.fromhex(step['keys']) if 'keys' in step else step['send'].encode())


def read_output(master, timeout):
    if not select.select([master], [], [], timeout)[0]:
        return None
    try:
        return os.read(master, 65536)
    except OSError:
        return b''


class Transcript:
    def __init__(self, cfg, pid):
        self.started = time.monotonic()
        self.deadline = self.started + cfg.get('timeoutSeconds', 10)
        self.steps = cfg['steps']
        self.pid = pid
        self.file = Path(cfg['output'])
        self.progress = Path(cfg['output'] + '.progress.json')
        self.output = bytearray()
        self.pending = bytearray()
        self.truncated = False
        self.offsets = []
        self.times = []
        self.observed = {}

    @property
    def stage(self):
        return len(self.offsets)

    def save(self, **details):
        self.progress.write_text(json.dumps({
            'stage': self.stage, 'expectedStages': len(self.steps),
            'actionOutputOffsets': self.offsets, 'actionElapsedSeconds': self.times,
            'elapsedSeconds': time.monotonic() - self.started, 'childPid': self.pid,
            **details,
        }))

    def capture(self, chunk):
        room = OUTPUT_LIMIT - len(self.output)
        self.output.extend(chunk[:room])
        if len(chunk) > room:
            self.truncated = True

    def observe(self, chunk, now):
        step = self.steps[self.stage]
        if chunk:
            self.pending.extend(chunk)
            for key, marker in step.get('observe', {}).items():
                if key not in self.observed and marker.encode() in self.pending:
                    self.observed[key] = now - self.started
        # A heading and its exact identity can occupy separate terminal rows.
        markers = step['wait']
        if isinstance(markers, list):
            return bool(markers) and all(marker and marker.encode() in self.pending for marker in markers)
        return markers.encode() in self.pending

    def advance(self, now):
        self.offsets.append(len(self.output))
        self.times.append(now - self.started)
        self.pending.clear()

    def observe_exit(self, chunk):
        # A child can exit between writing its final marker and the next read.
        # Only a passive last observation can finish here. Never replay actions,
        # bypass a guard or use shutdown output to complete a timed-out session.
        now = time.monotonic()
        if self.truncated or now >= self.deadline or self.stage != len(self.steps) - 1:
            return
        step = self.steps[self.stage]
        if not step.keys() <= {'wait', 'send', 'observe'} or step.get('send') != '' or not step.get('wait'):
            return
        if self.observe(chunk, now):
            self.advance(now)

    def drain(self, master, deadline, normal_exit=False):
        while time.monotonic() < deadline:
            chunk = read_output(master, .01)
            if not chunk:
                break
            self.capture(chunk)
            if normal_exit:
                self.observe_exit(chunk)


def interact(cfg, child, master, slave, log):
    # Some CLI checks explicitly expect a refusal. Always report the actual exit.
    expected_exit = cfg.get('expectedExit', 0)
    if type(expected_exit) is not int or not 0 <= expected_exit <= 255:
        raise ValueError('Expected a nonnegative process exit code')
    while time.monotonic() < log.deadline:
        chunk = read_output(master, .02)
        if chunk == b'':
            break
        if chunk:
            log.capture(chunk)
            log.file.write_bytes(log.output)
            if log.truncated:
                raise RuntimeError('Output cap')

        if child.poll() is not None:
            if chunk and child.returncode == expected_exit:
                log.observe_exit(chunk)
            break
        now = time.monotonic()
        if now >= log.deadline:
            break
        if log.stage < len(log.steps) and log.observe(chunk, now):
            step = log.steps[log.stage]
            if not ready(cfg, step, log.stage):
                continue
            prepare_step(cfg, step)
            if step.get('waitIdle'):
                with readonly(cfg) as db:
                    resource = db.execute(
                        'SELECT resource FROM conversation_state JOIN interaction_view ON conversation=selected'
                    ).fetchone()[0]
                if resource != 'IDLE':
                    continue
            check_state(cfg, step)
            send_input(cfg, step, child, master, slave)
            log.advance(time.monotonic())
            log.save()

    child.wait(timeout=1)
    log.drain(master, time.monotonic() + .1, normal_exit=child.returncode == expected_exit)
    if log.truncated:
        raise RuntimeError('Output cap')


def shutdown(cfg, child, master, log):
    forced = False
    end = None
    if child.poll() is None:
        if cfg.get('noForceKill'):
            child.terminate()
            end = time.monotonic() + cfg.get('gracefulShutdownSeconds', 3)
            while child.poll() is None and time.monotonic() < end:
                chunk = read_output(master, .02)
                if chunk == b'':
                    break
                if chunk:
                    log.capture(chunk)
        elif cfg.get('gracefulShutdownSeconds'):
            child.terminate()
            try:
                child.wait(timeout=cfg['gracefulShutdownSeconds'])
            except subprocess.TimeoutExpired:
                forced = True
                child.kill()
                child.wait()
        else:
            forced = True
            child.kill()
            child.wait()
    if child.poll() is not None:
        log.drain(master, end if end is not None else time.monotonic() + .1)
    return forced


def run(cfg, master, slave):
    resize(slave, cfg.get('rows', 36), cfg.get('columns', 140))
    mask = termios.ICANON | termios.ECHO | termios.ISIG
    original = termios.tcgetattr(slave)[3] & mask
    child = subprocess.Popen(cfg['command'], stdin=slave, stdout=slave, stderr=slave,
                             env=cfg['env'], cwd=cfg.get('cwd'), close_fds=True)
    log = Transcript(cfg, child.pid)
    failure = None
    try:
        log.progress.write_text(json.dumps({
            'stage': 0, 'expectedStages': len(log.steps), 'childPid': child.pid,
            'command': cfg['command'], 'cwd': cfg.get('cwd'), 'home': cfg['env'].get('GITJIG_HOME'),
            'forceKilled': False, 'elapsedSeconds': 0,
        }))
        interact(cfg, child, master, slave, log)
        print(json.dumps({
            'exitCode': child.returncode, 'stages': log.stage,
            'terminalRestored': termios.tcgetattr(slave)[3] & mask == original,
            'alternateEntered': b'\x1b[?1049h' in log.output,
            'alternateExited': b'\x1b[?1049l' in log.output,
        }))
    except BaseException as error:
        failure = type(error).__name__ + ': ' + str(error)
        raise
    finally:
        forced = shutdown(cfg, child, master, log)
        log.file.write_bytes(log.output)
        log.save(observedOutputSeconds=log.observed, error=failure, forceKilled=forced,
                 outputTruncated=log.truncated, exitCode=child.returncode)


if __name__ == '__main__':
    config = json.loads(Path(sys.argv[1]).read_text())
    master_fd, slave_fd = pty.openpty()
    try:
        run(config, master_fd, slave_fd)
    finally:
        os.close(master_fd)
        os.close(slave_fd)
