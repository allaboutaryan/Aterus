// Aterus dashboard entry point. Loaded as a module after the xterm script.
import {onUnauthorized} from './api.js';
import {$} from './dom.js';
import {startPwa} from './pwa.js';
import {startRouter} from './router.js';
import {bindAttach} from './views/attach.js';
import {bindAuth, boot, claimPairCode, showAuth, signedOut} from './views/auth.js';
import {bindCreate} from './views/create.js';
import {bindDevices} from './views/devices.js';
import {bindFiles, loadFiles} from './views/files.js';
import {bindSettings} from './views/settings.js';
import {bindTerminal} from './views/terminal.js';
import {refresh} from './views/workspace.js';

onUnauthorized(signedOut);
startPwa();
claimPairCode();
// Routes render only after sign-in, so a session link can find its session.
const start = () => boot().then(startRouter);
bindAuth({onApproved: start});
bindCreate();
bindTerminal({refresh, loadFiles});
bindFiles();
bindDevices();
bindAttach();
bindSettings();

start().catch(error => {
  showAuth();
  $('auth-error').textContent = error.message;
});
