// Aterus dashboard entry point. Loaded as a module after the xterm script.
import {onUnauthorized} from './api.js';
import {startPwa} from './pwa.js';
import {startRouter} from './router.js';
import {bindAttach} from './views/attach.js';
import {bindAuth, boot, bootFailed, claimPairCode, signedOut} from './views/auth.js';
import {bindCreate} from './views/create.js';
import {bindDevices} from './views/devices.js';
import {bindFiles, loadFiles} from './views/files.js';
import {bindProjects} from './views/projects.js';
import {bindPush, bindPushTaps, renewPush} from './views/push.js';
import {bindRefs} from './views/refs.js';
import {bindSessionList} from './views/session-list.js';
import {bindSettings} from './views/settings.js';
import {bindSetup} from './views/setup.js';
import {bindTerminal} from './views/terminal.js';
import {bindWelcome, firstRun} from './views/welcome.js';
import {refresh} from './views/workspace.js';

onUnauthorized(signedOut);
startPwa();
claimPairCode();
// Routes render only after sign-in, so a session link can find its session.
// On first run the owner lands on the welcome page instead of Sessions.
// Once signed in, notifications turned on here are sent to the host again (never a prompt).
const start = () => boot().then(firstRun).then(startRouter).then(() => { renewPush(); });
bindAuth({onApproved: start});
bindCreate();
bindProjects();
bindTerminal({refresh, loadFiles});
bindFiles();
bindRefs();
bindSessionList({refresh});
bindDevices();
bindWelcome();
bindAttach();
bindSettings();
bindSetup();
bindPush();
bindPushTaps();

start().catch(error => bootFailed(error, start));
