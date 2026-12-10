"""Version-aware CLI adapters. Probe output stays private; no account details leave here.

Kiro commands: https://kiro.dev/docs/cli/reference/cli-commands/
Session semantics: https://kiro.dev/docs/cli/chat/session-management/
Installed help remains authoritative for optional flags.
"""
import functools
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import subprocess
import time

from errors import ApiError

EXECUTABLES = {'kiro':'kiro-cli', 'claude':'claude', 'codex':'codex',
               'gemini':'gemini', 'opencode':'opencode', 'pi':'pi'}
MAX_OUTPUT = 1024 * 1024


def probe(argv, cwd=None, timeout=6):
    """Read-only subprocess with a deadline and output cap; never invoke a shell."""
    try:
        process = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.DEVNULL,
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    except OSError:
        return None, '', 'CLI could not be executed'
    chunks, size = [], 0
    deadline = time.monotonic() + timeout
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ)
    error = ''
    try:
        while selector.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                error = 'CLI probe timed out'
                break
            for key, _ in selector.select(min(remaining, .2)):
                block = os.read(key.fileobj.fileno(), 65536)
                if not block:
                    selector.unregister(key.fileobj)
                    continue
                size += len(block)
                if size > MAX_OUTPUT:
                    error = 'CLI probe exceeded output limit'
                    break
                chunks.append(block)
            if error:
                break
        if not error:
            try:
                process.wait(timeout=max(.01, deadline-time.monotonic()))
            except subprocess.TimeoutExpired:
                error = 'CLI probe timed out'
    finally:
        selector.close()
        if process.poll() is None:
            process.kill()
        process.wait()
        process.stdout.close()
    return process.returncode, b''.join(chunks).decode('utf-8', 'replace'), error


@functools.lru_cache(maxsize=32)
def _help(executable, stamp, subcommand):
    code, text, error = probe([executable, *subcommand, '--help'])
    return text if code == 0 and not error else ''


def help_text(agent, subcommand=()):
    executable = shutil.which(EXECUTABLES[agent])
    if not executable:
        return ''
    try:
        stamp = Path(executable).stat().st_mtime_ns
    except OSError:
        return ''
    return _help(executable, stamp, tuple(subcommand))


def _flag(text, flag):
    return re.search(r'(?<![\w-])' + re.escape(flag) + r'(?![\w-])', text) is not None


def command(agent, model='', resume=''):
    if agent not in EXECUTABLES:
        raise ValueError('Unknown agent')
    executable = shutil.which(EXECUTABLES[agent])
    if not executable:
        raise ApiError('This agent is not installed on this computer, or it is not on PATH.', 'AGENT_NOT_INSTALLED')
    for value in (model, resume):
        if not isinstance(value, str) or len(value) > 200 or any(ord(c) < 32 for c in value) or value.startswith('-'):
            raise ValueError('Invalid model or session ID')
    sub = ('chat',) if agent == 'kiro' else ()
    help_output = help_text(agent, sub)
    args = list(sub)
    if agent == 'codex' and resume:
        resume_help = help_text(agent, ('resume',))
        if 'SESSION_ID' not in resume_help:
            raise ValueError('Native resume is not verified for this CLI version')
        help_output = resume_help
        args = ['resume', resume]
    elif resume:
        flag = {'kiro':'--resume-id', 'claude':'--resume', 'opencode':'--session'}.get(agent)
        if not flag or not _flag(help_output, flag):
            raise ValueError('Native resume is not verified for this CLI version')
        args += [flag, resume]
    if agent == 'codex' and _flag(help_output, '--no-alt-screen'):
        args += ['--no-alt-screen']
    if model:
        if not _flag(help_output, '--model'):
            raise ValueError('Model selection is not verified for this CLI version')
        args += ['--model', model]
    return [executable, *args]


def agent_status(agent):
    executable = shutil.which(EXECUTABLES[agent])
    result = {'installed':bool(executable), 'version':None, 'auth':'unknown',
              'readiness':'not_installed' if not executable else 'unverified'}
    if not executable:
        return result
    code, output, error = probe([executable, '--version'])
    match = re.search(r'\b\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?\b', output)
    if code == 0 and match:
        result['version'] = match.group()
    checks = {'kiro':['whoami','--format','json'],
              'claude':['auth','status','--json'], 'codex':['login','status']}
    if agent == 'opencode':
        result['controls'] = controls(agent)
        result['readiness'] = 'provider_unverified'
        return result
    if agent not in checks:
        return result
    code, output, error = probe([executable, *checks[agent]])
    if error:
        result['readiness'] = 'probe_failed'
        return result
    try:
        data = json.loads(output)
    except ValueError:
        data = None
    if agent == 'kiro' and isinstance(data, dict) and 'account' in data:
        result['auth'] = 'signed_in' if code == 0 and data['account'] else 'signed_out'
    elif agent == 'claude' and isinstance(data, dict) and isinstance(data.get('loggedIn'), bool):
        result['auth'] = 'signed_in' if data['loggedIn'] else 'signed_out'
    elif agent == 'codex' and code == 0 and 'logged in' in output.lower():
        result['auth'] = 'signed_in'
    elif 'not logged in' in output.lower():
        result['auth'] = 'signed_out'
    if 'operation not permitted' in output.lower() or 'permission denied' in output.lower():
        result['readiness'] = 'access_blocked'
    elif result['auth'] != 'unknown':
        result['readiness'] = 'authentication_reported' if result['auth'] == 'signed_in' else 'login_required'
    return result


def _kiro_list(flag, cwd):
    executable = shutil.which(EXECUTABLES['kiro'])
    if not executable or not _flag(help_text('kiro', ('chat',)), flag):
        return None, 'This CLI version does not support this discovery command'
    code, output, error = probe([executable, 'chat', flag, '--format', 'json'], cwd=cwd)
    if error:
        return None, error
    if code != 0:
        if 'operation not permitted' in output.lower() or 'permission denied' in output.lower():
            return None, 'CLI account or session access is blocked by the execution environment'
        return None, 'CLI discovery failed; check login on the Mac'
    try:
        return json.loads(output), ''
    except ValueError:
        return None, 'CLI returned an unsupported JSON format'


def native_sessions(agent, cwd):
    """Only return exact IDs from CLI discovery in the selected workspace."""
    if agent == 'opencode':
        return opencode_sessions(cwd)
    if agent != 'kiro':
        return {'supported':False, 'items':[], 'error':'Native discovery is not implemented for this agent'}
    data, error = _kiro_list('--list-sessions', cwd)
    if error:
        return {'supported':True, 'items':[], 'error':error}
    if isinstance(data, dict) and isinstance(data.get('sessions'), list):
        data = data['sessions']
    if not isinstance(data, list):
        return {'supported':True, 'items':[], 'error':'CLI returned an unsupported session schema'}
    items = []
    for entry in data[:500]:
        if not isinstance(entry, dict):
            return {'supported':True, 'items':[], 'error':'CLI returned an unsupported session schema'}
        sid = entry.get('session_id', entry.get('id'))
        if not isinstance(sid, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,200}', sid):
            return {'supported':True, 'items':[], 'error':'CLI returned an unsupported session identity'}
        items.append({'id':sid, 'title':str(entry.get('title') or entry.get('name') or sid)[:160],
                      'cwd':str(Path(cwd).resolve())})
    return {'supported':True, 'items':items, 'error':''}


def validate_resume(agent, cwd, resume):
    if not resume or agent not in ('kiro', 'opencode'):
        return
    result = native_sessions(agent, cwd)
    if result['error']:
        raise ValueError(result['error'])
    if sum(item['id'] == resume for item in result['items']) != 1:
        raise ValueError('Native session ID is absent or ambiguous in this workspace')


def available_models(agent, cwd):
    if agent == 'opencode':
        return opencode_models(cwd)
    if agent != 'kiro':
        return {'supported':False, 'items':[], 'error':'Use a model ID supported by the installed agent'}
    data, error = _kiro_list('--list-models', cwd)
    if error:
        return {'supported':True, 'items':[], 'error':error}
    if isinstance(data, dict):
        data = data.get('models')
    if not isinstance(data, list):
        return {'supported':True, 'items':[], 'error':'CLI returned an unsupported model schema'}
    items = []
    for entry in data[:200]:
        model = entry if isinstance(entry, str) else entry.get('id', entry.get('model_id')) if isinstance(entry, dict) else None
        if not isinstance(model, str) or not model or len(model)>200 or model.startswith('-') or any(ord(c)<32 for c in model):
            return {'supported':True, 'items':[], 'error':'CLI returned an unsupported model identity'}
        items.append({'id':model, 'name':str(entry.get('name') or model)[:160] if isinstance(entry,dict) else model})
    return {'supported':True, 'items':items, 'error':''}


def controls(agent):
    """Terminal protocol, established from the installed CLI's root help."""
    if agent != 'opencode':
        return {'variant': 'standard', 'submit': '\r', 'login': agent in ('kiro', 'claude', 'codex')}
    root = help_text('opencode')
    if _flag(root, '--session'):
        return {'variant': 'modern', 'submit': '\r', 'login': bool(help_text('opencode', ('auth', 'login')))}
    if _flag(root, '--cwd') and _flag(root, '--output-format'):
        return {'variant': 'legacy-go', 'submit': '\x13', 'login': False,
                'notice': 'Legacy Go OpenCode: focus its editor before sending. Ctrl+S submits, Ctrl+O selects models, Ctrl+A opens sessions. Configure a provider in OpenCode; Claude CLI login is separate.'}
    return {'variant': 'unknown', 'submit': '\r', 'login': False,
            'notice': 'OpenCode version not recognized. Use the terminal directly; automatic prompt submission is unavailable.'}


def login_command(agent):
    if agent not in EXECUTABLES:
        raise ValueError('Unknown agent')
    executable = shutil.which(EXECUTABLES[agent])
    if not executable:
        raise ApiError('This agent is not installed on this computer, or it is not on PATH.', 'AGENT_NOT_INSTALLED')
    if agent == 'opencode':
        if not controls(agent)['login']:
            raise ValueError('This OpenCode version has no CLI login command. Configure its provider in the OpenCode terminal or its own configuration.')
        return [executable, 'auth', 'login']
    if agent not in ('kiro', 'claude', 'codex'):
        raise ValueError('Use the CLI directly to sign in to this agent')
    return [executable, *(['auth', 'login'] if agent == 'claude' else ['login'])]


def _opencode_query(arguments, cwd):
    code, output, error = probe([shutil.which(EXECUTABLES['opencode']), *arguments], cwd=cwd)
    if error:
        return None, error
    if code != 0:
        return None, 'OpenCode discovery failed; check its provider configuration and terminal on the Mac'
    return output, ''


def opencode_sessions(cwd):
    help_output = help_text('opencode', ('session', 'list')) if controls('opencode')['variant'] == 'modern' else ''
    if not _flag(help_output, '--format') or 'json' not in help_output.lower():
        return {'supported': False, 'items': [], 'error': 'This OpenCode version has no verified JSON session-list command. Open its session picker in the terminal (legacy: Ctrl+A).'}
    raw, error = _opencode_query(['session', 'list', '--format', 'json'], cwd)
    if error:
        return {'supported': True, 'items': [], 'error': error}
    try:
        data = json.loads(raw)
        if isinstance(data, dict):
            data = data.get('sessions')
        if not isinstance(data, list):
            raise ValueError()
        items = []
        for entry in data[:500]:
            if not isinstance(entry, dict):
                raise ValueError()
            sid = entry.get('id', entry.get('sessionId'))
            directory = entry.get('directory', entry.get('cwd'))
            if not isinstance(sid, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,200}', sid):
                raise ValueError()
            # Missing/relative project identity cannot authorize resume in a workspace.
            if not isinstance(directory, str) or not Path(directory).is_absolute():
                continue
            if Path(directory).resolve() != Path(cwd).resolve():
                continue
            items.append({'id': sid, 'title': str(entry.get('title') or entry.get('name') or sid)[:160], 'cwd': str(Path(directory).resolve())})
        return {'supported': True, 'items': items, 'error': ''}
    except (ValueError, TypeError, OSError):
        return {'supported': True, 'items': [], 'error': 'OpenCode returned an unsupported session schema'}


def opencode_models(cwd):
    root = help_text('opencode')
    if controls('opencode')['variant'] != 'modern' or not re.search(r'(?m)^\s*(?:opencode\s+)?models(?:\s|$)', root):
        return {'supported': False, 'items': [], 'error': 'Select a model inside this OpenCode terminal (legacy: Ctrl+O); CLI model discovery is unavailable.'}
    raw, error = _opencode_query(['models'], cwd)
    if error:
        return {'supported': True, 'items': [], 'error': error}
    # Do not pass warnings, config dumps or arbitrary log lines through as models.
    ids = list(dict.fromkeys(line.strip() for line in raw.splitlines() if re.fullmatch(r'[A-Za-z0-9_.:-]+/[A-Za-z0-9_./:-]+', line.strip())))[:200]
    return {'supported': True, 'items': [{'id': model, 'name': model} for model in ids],
            'error': '' if ids else 'No model IDs were returned; configure a provider in OpenCode'}


# Known problems, recognised by fixed text the agent itself prints. Each entry is (code, parts):
# every part must appear on one output line. Only text verified in the CLI's own source or
# official documentation is listed, with where it was verified. The page shows a fixed message for
# the code; nothing from the output is ever passed on. Kiro has no entries: its CLI is closed
# source and no wording is documented (its status check covers sign-in).
SIGN_IN_REQUIRED = 'AGENT_SIGN_IN_REQUIRED'
OPENCODE_CODER_MISSING = 'OPENCODE_CODER_MISSING'
PROBLEM_PATTERNS = {
    'claude': [
        # "Not logged in · Please run /login", "OAuth token revoked · Please run /login", "Login expired ·
        # Please run /login", "Please run /login · API Error: 401 …": @anthropic-ai/claude-code 2.1.337
        # bundle; https://code.claude.com/docs/en/errors.md#not-logged-in (also #login-expired,
        # #oauth-token-revoked-or-expired, #api-error-401-invalid-authentication-credentials)
        (SIGN_IN_REQUIRED, ('Please run /login',)),
        # "Authentication required · Sign in again to continue" (inside Claude Desktop): 2.1.337 bundle;
        # https://code.claude.com/docs/en/errors.md#not-logged-in
        (SIGN_IN_REQUIRED, ('Sign in again to continue',)),
        # Non-interactive mode: "Failed to authenticate. API Error: 401 …", "Failed to authenticate: OAuth
        # token revoked…": 2.1.337 bundle; https://code.claude.com/docs/en/errors.md#login-expired
        (SIGN_IN_REQUIRED, ('Failed to authenticate',)),
    ],
    'codex': [
        # "Your access token could not be refreshed … Please log out and sign in again." (five variants):
        # https://github.com/openai/codex/blob/90b9cdaa1fb2c4dc87af6f3924aebf7eed024c1d/codex-rs/login/src/auth/manager.rs#L248-L253
        (SIGN_IN_REQUIRED, ('could not be refreshed', 'sign in again')),
        # "Not logged in. Run `codex login` or set CODEX_API_KEY.":
        # https://github.com/openai/codex/blob/90b9cdaa1fb2c4dc87af6f3924aebf7eed024c1d/codex-rs/exec/src/lib.rs#L1162
        (SIGN_IN_REQUIRED, ('Not logged in. Run `codex login`',)),
    ],
    'gemini': [
        # https://github.com/google-gemini/gemini-cli/blob/47337ee168e88a99efc7a3f88fefcb539156d9e6/packages/cli/src/ui/auth/useAuth.ts#L103
        (SIGN_IN_REQUIRED, ('No authentication method selected.',)),
        # Failed or expired Google sign-in:
        # https://github.com/google-gemini/gemini-cli/blob/47337ee168e88a99efc7a3f88fefcb539156d9e6/packages/cli/src/ui/auth/useAuth.ts#L166
        # (also packages/cli/src/core/auth.ts#L67 and docs/resources/troubleshooting.md#L34)
        (SIGN_IN_REQUIRED, ('Failed to sign in. Message:',)),
        # https://github.com/google-gemini/gemini-cli/blob/47337ee168e88a99efc7a3f88fefcb539156d9e6/packages/cli/src/config/auth.ts#L25
        (SIGN_IN_REQUIRED, ('you must specify the GEMINI_API_KEY environment variable',)),
        # Headless: https://github.com/google-gemini/gemini-cli/blob/47337ee168e88a99efc7a3f88fefcb539156d9e6/packages/cli/src/validateNonInterActiveAuth.ts#L38
        (SIGN_IN_REQUIRED, ('Please set an Auth method in your',)),
        # https://github.com/google-gemini/gemini-cli/blob/47337ee168e88a99efc7a3f88fefcb539156d9e6/packages/core/src/code_assist/oauth2.ts#L262-L265
        (SIGN_IN_REQUIRED, ('Manual authorization is required but the current session is non-interactive',)),
    ],
    'opencode': [
        # 'Failed to initialize provider "<id>". Check credentials and configuration.':
        # https://github.com/anomalyco/opencode/blob/cd317bfd1b912bbd7d1de3dd6e519ce2f57b6fb9/packages/tui/src/util/error.ts#L34
        # and https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/cli/error.ts#L75
        (SIGN_IN_REQUIRED, ('Check credentials and configuration.',)),
        # https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/provider/provider.ts#L1223
        (SIGN_IN_REQUIRED, ('No providers are available',)),
        # https://github.com/anomalyco/opencode/blob/cd317bfd1b912bbd7d1de3dd6e519ce2f57b6fb9/packages/core/src/session/runner/model.ts#L20
        (SIGN_IN_REQUIRED, ('No model is available for session',)),
        # https://github.com/anomalyco/opencode/blob/cd317bfd1b912bbd7d1de3dd6e519ce2f57b6fb9/packages/tui/src/context/local.tsx#L416-L417
        (SIGN_IN_REQUIRED, ('No provider selected',)),
        # "… try running `opencode auth login <your provider URL>` to re-authenticate.":
        # https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/provider/error.ts#L61
        # and https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/cli/error.ts#L103-L105
        (SIGN_IN_REQUIRED, ('to re-authenticate', 'opencode auth login')),
        # Go OpenCode (opencode-ai/opencode), "agent coder not found":
        # https://github.com/opencode-ai/opencode/blob/73ee493265acf15fcd8caab2bc8cd3bd375b63cb/internal/llm/agent/agent.go#L710
        (OPENCODE_CODER_MISSING, ('agent coder not found',)),
        # https://github.com/opencode-ai/opencode/blob/73ee493265acf15fcd8caab2bc8cd3bd375b63cb/internal/config/config.go#L490
        (OPENCODE_CODER_MISSING, ('no valid provider available for agent',)),
    ],
    'pi': [
        # Shared by "No API key found…", "No models available…" and "No model selected…":
        # https://github.com/earendil-works/pi/blob/ff8cfd1f17f2a5362a41597a2d78f39d4ef7eb1a/packages/coding-agent/src/core/auth-guidance.ts#L8
        (SIGN_IN_REQUIRED, ('Use /login to log into a provider',)),
        # https://github.com/earendil-works/pi/blob/ff8cfd1f17f2a5362a41597a2d78f39d4ef7eb1a/packages/coding-agent/src/core/auth-guidance.ts#L22-L25
        (SIGN_IN_REQUIRED, ('No API key found for',)),
        # https://github.com/earendil-works/pi/blob/ff8cfd1f17f2a5362a41597a2d78f39d4ef7eb1a/packages/coding-agent/src/core/agent-session.ts#L621-L626
        (SIGN_IN_REQUIRED, ('Credentials may have expired or network is unavailable',)),
    ],
}
PROBLEM_WINDOW = 8192
_TERMINAL_CODES = re.compile(r'\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]')


def _echo_regions(typed):
    """Where each typed line can echo: from the log size when its first key was typed until the
    next line was started (or the end of the log). Entries are (offset, text).

    A trade-off: a full-screen agent that redraws an old message after the next input can show
    a notice for it. Ending regions there keeps a real error after a question about it visible.
    """
    entries = sorted(typed)
    regions = []
    for index, (offset, text) in enumerate(entries):
        later = next((other for other, _ in entries[index + 1:] if other > offset), None)
        regions.append((offset, later, text))
    return regions


def problem_code(agent, transcript, typed=(), start=0):
    """The code of a known problem in the last 8 KB of an agent's output, or ''.

    `transcript` is the log from byte `start`. Lines are read without terminal colour codes.
    Text the user typed never counts as the agent's: a typed line that contains a pattern part is
    removed from the log lines in its own echo region only, so a question about an error does not
    hide the agent printing that error later. `typed` holds (log offset, text) pairs.
    """
    patterns = PROBLEM_PATTERNS.get(agent)
    if not patterns:
        return ''
    data = transcript[-PROBLEM_WINDOW:]
    base = start + len(transcript) - len(data)
    regions = _echo_regions(typed)
    found = ''
    for match in re.finditer(rb'[^\r\n]+', data):
        line = _TERMINAL_CODES.sub('', match.group().decode('utf-8', 'replace'))
        first, last = base + match.start(), base + match.end()
        echoes = [text for offset, later, text in regions if offset < last and (later is None or later > first)]
        for code, parts in patterns:
            own = line
            for entry in echoes:
                if any(part in entry for part in parts):
                    own = own.replace(entry, '')
            if all(part in own for part in parts):
                found = code  # the latest line wins
    return found


# "Needs you": an agent waiting on an approval question. Only prompt text verified in the
# agent's own source at a pinned commit is listed. Claude Code and Kiro are closed source and Pi
# has no built-in approval prompts, so they are never flagged. The page shows a fixed label;
# nothing from the output is passed on.
ATTENTION_PATTERNS = {
    'codex': (
        # https://github.com/openai/codex/blob/0f2f1d2c848b00d98373915bbeed986f4df56438/codex-rs/tui/src/bottom_pane/approval_overlay.rs#L298
        'Would you like to run the following command?',
        # https://github.com/openai/codex/blob/0f2f1d2c848b00d98373915bbeed986f4df56438/codex-rs/tui/src/bottom_pane/approval_overlay.rs#L319
        'Would you like to grant these permissions?',
        # https://github.com/openai/codex/blob/0f2f1d2c848b00d98373915bbeed986f4df56438/codex-rs/tui/src/bottom_pane/approval_overlay.rs#L323
        'Would you like to make the following edits?',
    ),
    'gemini': (
        # https://github.com/google-gemini/gemini-cli/blob/35ffa2f5c33482848418bda71b8e3585b93d2d6b/packages/cli/src/ui/components/messages/ToolConfirmationMessage.tsx#L696
        'Apply this change?',
        # https://github.com/google-gemini/gemini-cli/blob/35ffa2f5c33482848418bda71b8e3585b93d2d6b/packages/cli/src/ui/components/messages/ToolConfirmationMessage.tsx#L831
        'Allow execution of',
        # https://github.com/google-gemini/gemini-cli/blob/35ffa2f5c33482848418bda71b8e3585b93d2d6b/packages/cli/src/ui/components/messages/ToolConfirmationMessage.tsx#L893
        'Do you want to proceed?',
    ),
    'opencode': (
        # https://github.com/anomalyco/opencode/blob/cf48bfeaac277014fc632e83b091ca4848b2919b/packages/tui/src/routes/session/permission.tsx#L219
        'Permission required',
    ),
}


def needs_you(agent, transcript, start=0, since=0):
    """Whether the last 8 KB of output ask the user an approval question after the last input.

    `transcript` is the log from byte `start`; `since` is the log size when input last arrived,
    so a question that was answered no longer counts. Lines are read without colour codes.
    """
    patterns = ATTENTION_PATTERNS.get(agent)
    if not patterns:
        return False
    data = transcript[-PROBLEM_WINDOW:]
    base = start + len(transcript) - len(data)
    for match in re.finditer(rb'[^\r\n]+', data):
        if base + match.start() < since:
            continue
        line = _TERMINAL_CODES.sub('', match.group().decode('utf-8', 'replace'))
        if any(text in line for text in patterns):
            return True
    return False


# ---- Question signals (opt-in per agent, per run). Agents that can announce a question send an
# escape sequence on purpose when asked to; Aterus asks only through this run's argv or env and
# never edits the agent's own settings files. Sources (pinned):
# - Codex: tui.notifications takes a list of types; approval-requested, async-question and
#   plan-mode-prompt are questions, agent-turn-complete is not. Texts "Approval requested: …",
#   "Codex wants to edit …", "Approval requested by …", "Plan mode prompt: …", "Question: …".
#   https://github.com/openai/codex/blob/0f2f1d2c848b00d98373915bbeed986f4df56438/codex-rs/tui/src/chatwidget/notifications.rs
#   https://github.com/openai/codex/blob/0f2f1d2c848b00d98373915bbeed986f4df56438/codex-rs/config/src/types.rs
# - Gemini CLI: general.enableNotifications (default false) and general.notificationMethod; the
#   "attention" message is "Gemini CLI needs your attention", completion is "… session complete".
#   A system defaults file never overrides the user's own settings.
#   https://github.com/google-gemini/gemini-cli/blob/35ffa2f5c33482848418bda71b8e3585b93d2d6b/packages/cli/src/utils/terminalNotifications.ts
#   https://github.com/google-gemini/gemini-cli/blob/35ffa2f5c33482848418bda71b8e3585b93d2d6b/packages/cli/src/config/settingsSchema.ts
# - Claude Code: --settings for this session, with PermissionRequest and PreToolUse
#   (AskUserQuestion) hooks that append one fixed word to a file Aterus names in the environment.
#   Whether these hooks add to the user's own hooks is not verified, so it stays opt-in.
SIGNAL_AGENTS = ('codex', 'gemini', 'claude')
SIGNAL_CARRY = 600
CODEX_SIGNAL_TYPES = ('approval-requested', 'async-question', 'plan-mode-prompt')
# At most two ESC bytes before ] (tmux doubles them): a run of ESC bytes cannot make the scan slow.
_SIGNAL = re.compile(rb'\x1b{1,2}\](?:9;(?!4;)|777;notify;)([^\x07\x1b]{0,512})(?:\x07|\x1b{1,2}\\)')
_SIGNAL_START = re.compile(rb'\x1b{1,2}\](?:9|777)[^\x07]*\Z')
_QUESTION_TEXT = {
    'codex': (b'Approval requested', b'Codex wants to edit', b'Plan mode prompt:', b'Question:'),
    'gemini': (b'Gemini CLI needs your attention',),
}
_HOOK_WORDS = {b'permission': 'question', b'question': 'question'}


def scan_signals(agent, data, carry=b''):
    """(['question', …], carry): question signals in a chunk of output. carry holds the start of
    a sequence cut off at the end of the chunk; pass it back with the next chunk."""
    texts = _QUESTION_TEXT.get(agent)
    if not texts:
        return [], b''
    buffer = carry + data
    if b'\x1b' not in buffer:
        return [], b''
    found, end = [], 0
    for match in _SIGNAL.finditer(buffer):
        end = match.end()
        if match.group(1).lstrip().startswith(texts):
            found.append('question')
    return found, _pending_signal(buffer[end:])


_OPENERS = (b']9;', b']777;notify;')


def _pending_signal(rest):
    """The start of a signal at the end of the output, to scan again with the next chunk: an
    unfinished sequence, or just its first bytes (ESC, ESC ], ESC ]7 …)."""
    start = rest.rfind(b'\x1b]')
    if start >= 0:
        start -= rest[start - 1:start] == b'\x1b'
        if _SIGNAL_START.match(rest, start):
            return rest[start:][-SIGNAL_CARRY:]
    at = rest.rfind(b'\x1b', max(0, len(rest) - 16))
    if at < 0:
        return b''
    at -= rest[at - 1:at] == b'\x1b'
    core = rest[at:].lstrip(b'\x1b')
    return rest[at:] if any(opener.startswith(core) for opener in _OPENERS) else b''


def signal_events(data):
    """Signals from a hook file: complete lines holding exactly one known word. Anything else,
    and a line still being written, is ignored."""
    return [_HOOK_WORDS[line] for line in data.split(b'\n')[:-1] if line in _HOOK_WORDS]


def _private_file(path, text):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o600)
    with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
        stream.write(text)
    return Path(path)


def signal_launch(agent, argv, events, folder, sid):
    """(argv, env, files) for one run with question signals on. Global flags go right after the
    executable; files are 0600 in Aterus's own data folder and removed when the session ends."""
    help_output = help_text(agent) if agent in ('codex', 'claude') else ''
    if agent == 'codex' and (_flag(help_output, '-c') or _flag(help_output, '--config')):
        kinds = ','.join('"%s"' % kind for kind in CODEX_SIGNAL_TYPES)
        extra = ['-c', 'tui.notifications=[%s]' % kinds, '-c', 'tui.notification_method="osc9"',
                 '-c', 'tui.notification_condition="always"']
        return [argv[0], *extra, *argv[1:]], {}, []
    if agent == 'gemini' and 'GEMINI_CLI_SYSTEM_DEFAULTS_PATH' not in os.environ:
        path = _private_file(Path(folder) / (sid + '-gemini.json'),
                             json.dumps({'general': {'enableNotifications': True, 'notificationMethod': 'osc9'}}))
        return list(argv), {'GEMINI_CLI_SYSTEM_DEFAULTS_PATH': str(path)}, [path]
    if agent == 'claude' and _flag(help_output, '--settings'):
        def hook(word):
            return {'type': 'command', 'command': "printf '%s\\n' >> \"$ATERUS_SIGNAL_FILE\"" % word}
        settings = {'hooks': {'PermissionRequest': [{'hooks': [hook('permission')]}],
                              'PreToolUse': [{'matcher': 'AskUserQuestion', 'hooks': [hook('question')]}]}}
        path = _private_file(Path(folder) / (sid + '-claude.json'), json.dumps(settings))
        return [argv[0], '--settings', str(path), *argv[1:]], {'ATERUS_SIGNAL_FILE': str(events)}, [path]
    return list(argv), {}, []
