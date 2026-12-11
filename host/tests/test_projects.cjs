// Projects (Phase 16): the top-bar switcher, project cards in New session, and the owner
// computer's Workspaces page. Phones send a project id and a relative folder, never a path.
// Fixtures only: no browser, network, tunnel, folder dialog or real agent.
const assert = require('node:assert/strict');
const {createHost, fail, load, tick} = require('./fixtures/dom.cjs');

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

const saved = {};
setGlobal('localStorage', {getItem: key => saved[key] ?? null, setItem: (key, value) => { saved[key] = String(value); },
  removeItem: key => { delete saved[key]; }});

const AGENTS = [{id: 'claude', name: 'Claude Code', installed: true, version: '2.1.0', readiness: 'unverified'},
  {id: 'codex', name: 'Codex', installed: true, version: '0.9.0', readiness: 'unverified'},
  {id: 'pi', name: 'Pi', installed: false, readiness: 'not_installed'}];
const PHONE_LIST = [
  {id: 'w2', name: 'site', pinned: true, used: 200, default: false, missing: false},
  {id: 'w1', name: 'aterus', pinned: false, used: 100, default: true, missing: false},
  {id: 'w3', name: 'old-notes', pinned: false, used: null, default: false, missing: true},
];
const withPaths = list => list.map(item => ({...item, path: '/Users/me/' + item.name}));
const phoneState = (list = PHONE_LIST) => ({owner: false, device: 'Phone', sessions: [], agents: AGENTS,
  workspaces: list, default_workspace: 'w1'});
const ownerState = (list = withPaths(PHONE_LIST)) => ({owner: true, device: 'This computer', workspace: '/Users/me/aterus',
  sessions: [], agents: AGENTS, workspaces: list, default_workspace: 'w1'});

const FOLDERS = {
  w1: {'': {path: '', parent: null, truncated: false, folders: [{name: 'host', path: 'host'}]},
    host: {path: 'host', parent: '', truncated: false, folders: []}},
  w2: {'': {path: '', parent: null, truncated: false, folders: [{name: 'app', path: 'app'}]},
    app: {path: 'app', parent: '', truncated: false, folders: []}},
};

const buttons = list => list.children.map(item => item.children[0]);
const names = list => buttons(list).map(button => button.children[0].textContent);
const pressed = list => buttons(list).filter(button => button.attributes['aria-pressed'] === 'true').map(b => b.children[0].textContent);
const submit = form => form.onsubmit({preventDefault() {}});

let projects, bindCreate;

function host(state) {
  const h = createHost();
  projects.bindProjects();
  bindCreate();
  h.route({
    'GET /api/state': () => state,
    'GET /api/agent-controls': () => ({login: true, variant: 'standard'}),
    'GET /api/folders': ({query}) => FOLDERS[query.get('workspace') || 'w1'][query.get('path') || ''],
  });
  return h;
}

(async () => {
  const {store} = await load('store.js');
  projects = await load('views/projects.js');
  ({bindCreate} = await load('views/create.js'));
  const {refresh} = await load('views/workspace.js');
  const {render} = await load('router.js');
  setGlobal('addEventListener', () => {});
  const location = {pathname: '/', search: '', hash: '#/sessions'};
  setGlobal('location', location);
  setGlobal('history', {replaceState() {}, pushState() {}});
  createHost();

  // ---- Which project this device works in.
  {
    store.state = phoneState();
    assert.equal(projects.currentProject().id, 'w1', 'no choice yet: the folder Aterus started with');
    saved['aterus-project'] = 'w2';
    assert.equal(projects.currentProject().id, 'w2', 'the choice made on this device');
    saved['aterus-project'] = 'w3';
    assert.equal(projects.currentProject().id, 'w1', 'a missing folder is never the current project');
    saved['aterus-project'] = 'gone';
    assert.equal(projects.currentProject().id, 'w1');
    // A host from before workspaces: its one folder, sent as a path (owner computer only).
    assert.deepEqual(projects.projects({workspace: '/w'}).map(p => [p.id, p.name, p.path]), [['', 'Workspace', '/w']]);
    assert.deepEqual(projects.projects({}), []);
    assert.deepEqual(projects.matching('SIT').map(p => p.id), ['w2'], 'search ignores case');
    assert.deepEqual(projects.matching('', store.state, 2).map(p => p.id), ['w2', 'w1'], 'the host order: pinned, then recent');
    assert.equal(projects.projectNote(PHONE_LIST[0]), 'Pinned');
    assert.equal(projects.projectNote(PHONE_LIST[2]), 'Missing on the computer');
  }

  // ---- Top bar: the current project; tap to switch. Phones get no Manage link.
  {
    const h = host(phoneState());
    store.state = phoneState();
    delete saved['aterus-project'];
    await refresh();
    assert.equal(h.$('project-switch').hidden, false);
    assert.equal(h.$('project-name').textContent, 'aterus');
    assert.equal(h.$('workspace-path').textContent, 'aterus', 'the overview names the project');
    assert.equal(h.$('nav-workspaces').hidden, true, 'phones have no Workspaces link');
    h.$('project-switch').onclick();
    assert.equal(h.$('project-dialog').open, true);
    assert.deepEqual(names(h.$('project-options')), ['site', 'aterus', 'old-notes']);
    assert.deepEqual(pressed(h.$('project-options')), ['aterus']);
    assert.equal(buttons(h.$('project-options'))[2].disabled, true, 'a missing folder cannot be chosen');
    assert.equal(h.$('project-manage').hidden, true);
    h.$('project-search').value = 'zz';
    h.$('project-search').oninput();
    assert.deepEqual(names(h.$('project-options')), []);
    assert.equal(h.$('project-search-status').textContent, 'No project has that name.');
    h.$('project-search').value = 'si';
    h.$('project-search').oninput();
    let changed = null;
    projects.onProjectChange(project => { changed = project.id; });
    buttons(h.$('project-options'))[0].onclick();
    assert.equal(h.$('project-dialog').open, false);
    assert.equal(saved['aterus-project'], 'w2');
    assert.equal(changed, 'w2');
    assert.equal(h.$('project-name').textContent, 'site');
    assert.equal(h.$('workspace-path').textContent, 'site');
  }

  // ---- New session on a phone: project cards, folders by project id, no path anywhere.
  {
    const h = host(phoneState());
    store.state = phoneState();
    saved['aterus-project'] = 'w1';
    await refresh();
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.$('cwd-field').hidden, true, 'phones cannot type a path');
    assert.equal(h.$('create-project-field').hidden, false);
    assert.deepEqual(names(h.$('create-projects')), ['site', 'aterus', 'old-notes']);
    assert.deepEqual(pressed(h.$('create-projects')), ['aterus'], 'starts in the current project');
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=&workspace=w1');
    assert.equal(h.$('folder-project').textContent, 'aterus · ');
    assert.equal(h.$('folder-current').textContent, 'Workspace root');

    // Another project: its own folders, chosen by id.
    await buttons(h.$('create-projects'))[0].onclick();
    await tick();
    assert.deepEqual(pressed(h.$('create-projects')), ['site']);
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=&workspace=w2');
    await h.$('folder-list').children[0].children[0].onclick();
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=app&workspace=w2');
    assert.equal(h.$('folder-project').textContent, 'site · ');
    assert.equal(h.$('folder-current').textContent, 'app');

    // Earlier sessions and models are found by project and folder.
    h.route({'GET /api/native-sessions': () => ({sessions: []})});
    h.$('agent-select').value = 'claude';  // the readiness cards are drawn once per page, not per fixture
    await h.$('discover-sessions').onclick();
    assert.match(h.requests('GET /api/native-sessions')[0].url, /\?agent=claude&workspace=w2&folder=app$/);

    // Search narrows the cards; the choice is kept.
    h.$('create-project-search').value = 'ATER';
    h.$('create-project-search').oninput();
    assert.deepEqual(names(h.$('create-projects')), ['aterus']);
    h.$('create-project-search').value = '';
    h.$('create-project-search').oninput();

    let body = null;
    h.route({'POST /api/sessions': request => { body = request.body; return {id: 'n1', agent: 'claude', title: 'x', state: 'running', created: 1}; },
      'GET /api/output': () => ({data: '', offset: 0, state: 'running'})});
    await submit(h.$('create-form')).catch(() => {});
    assert.equal(body.workspace, 'w2');
    assert.equal(body.folder, 'app');
    assert.equal('cwd' in body, false, 'no path is sent from a phone');
  }

  // ---- Each project remembers the agent and the folder this device last used in it, so New
  // session opens where that work is. Device-local, and never a path.
  {
    const h = host(phoneState());
    store.state = phoneState();
    saved['aterus-project'] = 'w2';
    delete saved['aterus-place-w2'];
    h.route({
      'GET /api/folders': ({query}) => FOLDERS[query.get('workspace') || 'w1'][query.get('path') || '']
        || fail(404, 'That folder is no longer in this project.', 'NOT_FOUND'),
      'GET /api/native-sessions': () => ({sessions: []}),
      'POST /api/sessions': () => ({id: 'n2', agent: 'codex', title: 'x', state: 'running', created: 1}),
      'GET /api/output': () => ({data: '', offset: 0, state: 'running'}),
    });
    await refresh();
    h.$('new-session').onclick();
    await tick();
    h.$('agent-select').value = 'codex';
    h.$('agent-select').onchange();
    await h.$('folder-list').children[0].children[0].onclick();
    await tick();
    await submit(h.$('create-form'));
    await tick();
    assert.deepEqual(JSON.parse(saved['aterus-place-w2']), {agent: 'codex', folder: 'app'},
      'the agent and the folder inside the project, never a path');

    // Opening the sheet again starts where that project left off.
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=app&workspace=w2');
    assert.equal(h.$('folder-current').textContent, 'app');
    assert.equal(h.$('agent-select').value, 'codex');
    assert.equal(h.$('create-place-text').textContent, 'site / app');
    h.$('create-dialog').close();

    // Another project is not affected by it.
    saved['aterus-project'] = 'w1';
    projects.setProject('w1');
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.requests('GET /api/folders').at(-1).url, '/api/folders?path=&workspace=w1');
    assert.equal(h.$('agent-select').value, 'codex', 'a project with nothing remembered keeps the agent already chosen');
    h.$('create-dialog').close();

    // The folder was removed, or the agent uninstalled: the project root and an installed
    // agent, with no error for something the user did not do.
    saved['aterus-project'] = 'w2';
    projects.setProject('w2');
    saved['aterus-place-w2'] = JSON.stringify({agent: 'pi', folder: 'app/gone'});
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.$('folder-current').textContent, 'Workspace root');
    assert.equal(h.$('folder-status').textContent, '');
    assert.equal(h.$('agent-select').value, 'codex', 'an agent that is not installed is not chosen');
    h.$('create-dialog').close();

    // Nothing malformed is trusted: a stored path or a walk upwards is ignored.
    for (const folder of ['/Users/me/site/app', 'app/../../etc', 'x'.repeat(300)]) {
      saved['aterus-place-w2'] = JSON.stringify({agent: 'claude', folder});
      h.$('new-session').onclick();
      await tick();
      assert.equal(h.$('folder-current').textContent, 'Workspace root', folder + ' is ignored');
      h.$('create-dialog').close();
    }
    saved['aterus-place-w2'] = 'not json';
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.$('folder-current').textContent, 'Workspace root');
    h.$('create-dialog').close();
    delete saved['aterus-place-w2'];
  }

  // ---- The project is removed on the computer while the sheet is open: the choice falls back.
  {
    const h = host(phoneState());
    store.state = phoneState();
    saved['aterus-project'] = 'w2';
    await refresh();
    h.$('new-session').onclick();
    await tick();
    assert.deepEqual(pressed(h.$('create-projects')), ['site']);
    const after = phoneState(PHONE_LIST.slice(1));
    h.route({'GET /api/state': () => after});
    await refresh();
    await tick();
    assert.equal(saved['aterus-project'], undefined, 'a removed project is forgotten on this device');
    assert.equal(projects.currentProject().id, 'w1');
    assert.deepEqual(pressed(h.$('create-projects')), ['aterus']);
    assert.equal(h.$('folder-status').textContent, 'That project was removed on the computer. Choose another one.');
    assert.deepEqual(projects.projectPlace(), {workspace: 'w1', folder: ''}, 'sign-in starts in the current project');
    assert.deepEqual(projects.projectPlace({workspace: '/w'}), {cwd: '/w'}, 'older hosts: the path');
    h.$('create-dialog').close();
  }

  // ---- One project: no cards to choose from.
  {
    const h = host(phoneState([PHONE_LIST[1]]));
    store.state = phoneState([PHONE_LIST[1]]);
    await refresh();
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.$('create-project-field').hidden, true);
    assert.equal(h.$('folder-project').textContent, '', 'the only project is not repeated');
  }

  // ---- Where folders cannot be browsed, a phone starts in the project folder.
  {
    const h = host(phoneState());
    h.route({'GET /api/folders': () => fail(400, 'Windows project files are disabled until reparse-point-safe access is verified', 'BAD_REQUEST')});
    store.state = phoneState();
    await refresh();
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.$('advanced').open, false, 'no typed path to offer');
    assert.match(h.$('folder-status').textContent, /starts in the project folder\.$/);
  }

  // ---- The owner computer sees the path and may type one.
  {
    const h = host(ownerState());
    store.state = ownerState();
    saved['aterus-project'] = 'w2';
    await refresh();
    assert.equal(h.$('nav-workspaces').hidden, false);
    h.$('new-session').onclick();
    await tick();
    assert.equal(h.$('cwd-field').hidden, false);
    assert.equal(h.$('cwd').value, '/Users/me/site');
    await h.$('folder-list').children[0].children[0].onclick();
    assert.equal(h.$('cwd').value, '/Users/me/site/app');
    h.$('cwd').value = '/Users/me/elsewhere';
    await h.$('cwd').onchange();
    let body = null;
    h.route({'POST /api/sessions': request => { body = request.body; return {id: 'n2', agent: 'claude', title: 'x', state: 'running', created: 1}; },
      'GET /api/output': () => ({data: '', offset: 0, state: 'running'})});
    await submit(h.$('create-form')).catch(() => {});
    assert.equal(body.cwd, '/Users/me/elsewhere', 'a typed path is sent as typed; the host checks it');
    assert.equal('workspace' in body, false);

    // A typed path inside the project that the picker cannot open is still what is sent.
    h.route({'GET /api/folders': ({query}) => query.get('path') === 'typo'
      ? fail(400, 'That file or folder was not found.', 'FILE_NOT_FOUND') : FOLDERS.w2['']});
    h.$('cwd').value = '/Users/me/site/typo';
    await h.$('cwd').onchange();
    assert.equal(h.$('folder-status').textContent, 'That file or folder was not found.');
    await submit(h.$('create-form')).catch(() => {});
    assert.equal(body.cwd, '/Users/me/site/typo', 'never a different folder from the one shown');
    // Browsing back into the project drops the typed path.
    h.$('cwd').value = '/Users/me/site';
    await h.$('cwd').onchange();
    await submit(h.$('create-form')).catch(() => {});
    assert.deepEqual([body.workspace, body.folder, 'cwd' in body], ['w2', '', false]);
    h.$('create-dialog').close();
  }

  // ---- Workspaces page: owner computer only.
  {
    const h = host(ownerState());
    store.state = ownerState();
    location.hash = '#/workspaces';
    render();
    assert.equal(h.$('workspaces-page').hidden, false);
    assert.equal(h.$('workspace-owner').hidden, false);
    assert.equal(h.$('workspace-choose').hidden, false);
    store.state.platform = 'win32';
    projects.renderWorkspaces();
    assert.equal(h.$('workspace-choose').hidden, true, 'no folder dialog on Windows: type the path');
    store.state.platform = 'darwin';
    projects.renderWorkspaces();
    const rows = h.$('workspace-list').children;
    assert.deepEqual(rows.map(row => row.children[0].children[0].textContent), ['site', 'aterus', 'old-notes']);
    assert.equal(rows[0].children[0].children[1].textContent, '/Users/me/site', 'the owner sees the path');
    assert.equal(rows[1].children[0].children[2].textContent, 'Started with');
    assert.deepEqual(rows[1].children[1].children.map(b => b.textContent), ['Pin'], 'the starting folder cannot be removed');
    assert.deepEqual(rows[0].children[1].children.map(b => b.attributes['aria-label']), ['Unpin site', 'Remove site']);

    // Pin.
    h.route({'POST /api/workspaces/pin': ({body}) => ({workspaces: withPaths(PHONE_LIST).map(item => item.id === body.id ? {...item, pinned: body.pinned} : item)})});
    await rows[1].children[1].children[0].onclick();
    assert.deepEqual(h.requests('POST /api/workspaces/pin')[0].body, {id: 'w1', pinned: true});
    assert.equal(h.$('workspace-status').textContent, 'aterus pinned.');
    assert.equal(store.state.workspaces[1].pinned, true);

    // Remove asks first; Keep it does nothing.
    const remove = h.$('workspace-list').children[0].children[1].children[1];
    remove.onclick();
    assert.equal(h.$('workspace-remove-dialog').open, true);
    assert.match(h.$('workspace-remove-text').textContent, /^Agents will no longer be able to start in site\. .*Nothing in the folder is changed\.$/);
    h.$('workspace-remove-cancel').onclick();
    assert.equal(h.requests('POST /api/workspaces/remove').length, 0);
    remove.onclick();
    h.route({'POST /api/workspaces/remove': () => fail(400, 'End the sessions running in this folder first.', 'WORKSPACE_BUSY')});
    await h.$('workspace-remove-confirm').onclick();
    assert.equal(h.$('workspace-error').textContent, 'Sessions are still running in that folder. End them first, then remove it.');
    remove.onclick();
    h.route({'POST /api/workspaces/remove': () => ({workspaces: withPaths(PHONE_LIST).slice(1)})});
    await h.$('workspace-remove-confirm').onclick();
    assert.deepEqual(h.requests('POST /api/workspaces/remove').at(-1).body, {id: 'w2'});
    assert.equal(h.$('workspace-status').textContent, 'site removed.');
    assert.equal(h.$('workspace-list').children.length, 2);

    // Add with the computer's folder dialog, or cancel it.
    const added = {id: 'w4', name: 'blog', pinned: false, used: null, default: false, missing: false, path: '/Users/me/blog'};
    h.route({'POST /api/workspaces/choose': () => ({workspace: added, workspaces: [...withPaths(PHONE_LIST).slice(1), added]})});
    await h.$('workspace-choose').onclick();
    assert.equal(h.$('workspace-status').textContent, 'blog added.');
    assert.equal(h.$('workspace-choose').disabled, false);
    h.route({'POST /api/workspaces/choose': () => ({cancelled: true, workspaces: store.state.workspaces})});
    await h.$('workspace-choose').onclick();
    assert.equal(h.$('workspace-status').textContent, 'No folder was added.');
    h.route({'POST /api/workspaces/choose': () => fail(400, 'This computer has no folder dialog Aterus can open. Type the folder path instead.', 'PICKER_UNAVAILABLE')});
    await h.$('workspace-choose').onclick();
    assert.match(h.$('workspace-error').textContent, /Type the folder path instead\.$/);
    assert.equal(h.$('workspace-status').textContent, '');

    // Or type a path; refusals say why.
    await submit(h.$('workspace-form'));
    assert.equal(h.$('workspace-error').textContent, 'Type the full path of a folder on this computer.');
    h.$('workspace-input').value = ' /Users/me ';
    h.route({'POST /api/workspaces/add': () => fail(400, 'Choose a project folder, not your home folder or a folder that holds it.', 'WORKSPACE_REFUSED')});
    await submit(h.$('workspace-form'));
    assert.deepEqual(h.requests('POST /api/workspaces/add')[0].body, {path: '/Users/me'});
    assert.match(h.$('workspace-error').textContent, /not your home folder/);
    assert.equal(h.$('workspace-input').value, ' /Users/me ', 'kept to correct');
    h.$('workspace-input').value = '/Users/me/notes';
    const notes = {...added, id: 'w5', name: 'notes', path: '/Users/me/notes'};
    h.route({'POST /api/workspaces/add': () => ({workspace: notes, workspaces: [...store.state.workspaces, notes]})});
    await submit(h.$('workspace-form'));
    assert.equal(h.$('workspace-input').value, '');
    assert.equal(h.$('workspace-status').textContent, 'notes added.');
    assert.equal(h.$('workspace-error').textContent, '');
  }

  // ---- A phone that opens #/workspaces is told folders are added on the computer.
  {
    const h = host(phoneState());
    store.state = phoneState();
    location.hash = '#/workspaces';
    render();
    assert.equal(h.$('workspace-owner').hidden, true);
    assert.equal(h.$('workspace-phone').hidden, false);
    assert.deepEqual(h.$('workspace-list').children, [], 'no list, so no names or paths');
  }

  console.log('PASS: projects — the current project per device and the top-bar switcher; New session project cards with search, folders and earlier sessions by project id, phones never send or see a path; the owner computer types a path; Workspaces page adds by folder dialog or typed path, pins, and removes after asking (fixtures only)');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
