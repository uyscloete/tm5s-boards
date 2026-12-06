// Board View V3 on the website (J23). V3 makes every call through one place (tools/board-view-v3/api.js, which calls
// fetch); here fetch is answered from the robot cells' shared copy (TM5S tm5s_mcp/stand_sync.py), filtered and paged
// the way the cell's service does (tm5s_mcp/point_measurements.py overview and point). Every press that would move a
// robot or change a board is refused, and says why where the person is looking. Nothing is hidden: V3's controls stay.
// New results arrive by Realtime; after a lost connection or a sleeping tab the page asks for everything changed since
// the newest change it holds.
(function () {
  const ROBOT_ONLY = 'Robot actions run on the robot cell. This website shows saved boards and results.';
  const EDIT_ONLY = 'Changes to a board are made on a robot cell. This website shows saved boards and results.';
  const CELL_ONLY = 'This is read on the robot cell itself. This website shows saved boards and results.';
  // Every call V3 makes, and what the website does with it: 'GET /api/x' or 'POST /api/x'; a name ending in '/' is
  // a family (/api/jobs/<id>). tests/test_stand_sync.py fails when V3 makes a call listed in none of these.
  const ANSWERED = ['GET /api/measurements', 'GET /api/measurements/overview', 'GET /api/measurements/point',
    'GET /api/golden-capture', 'GET /api/app-verification', 'GET /api/board-heights', 'GET /api/test-plans',
    'GET /api/v3/home', 'GET /api/v3/tests', 'GET /api/v3/tests/points', 'GET /api/v3/notes', 'GET /api/v3/known-repairs',
    'GET /api/chip-facts', 'GET /api/chip-places', 'GET /api/nets', 'GET /api/connections', 'GET /api/v3/connections',
    // Answered on this page only, as before: the sample choice and the tool shown are this person's view.
    'POST /api/verification-selection'];
  // Reads only a cell can answer: the robot's own state, its cameras, its jobs, a board under test's live plan.
  const CELL_READS = ['GET /api/state', 'GET /api/alignment', 'GET /api/app-mode', 'GET /api/board-run', 'GET /api/board-setup',
    'GET /api/cell-settings', 'GET /api/commands', 'GET /api/connections/net', 'GET /api/corner-review/',
    'GET /api/golden-capture/retest-flat', 'GET /api/gantry', 'GET /api/gantry/aim',
    'GET /api/gantry/height-spots', 'GET /api/gantry/huntron', 'GET /api/gantry/needle-pad', 'GET /api/golden-capture/continue',
    'GET /api/jobs/', 'GET /api/measurements/huntron', 'GET /api/measurements/missing', 'GET /api/pad-review',
    'GET /api/part-check', 'GET /api/photo-progress', 'GET /api/probe-check', 'GET /api/runs/', 'GET /api/test-plans/master',
    'GET /api/v3/fault', 'GET /api/v3/fault/traces', 'GET /api/v3/handmm', 'GET /api/v3/meter-run', 'GET /api/v3/missed-points',
    'GET /api/v3/tests/by-hand', 'GET /api/v3/tests/plan', 'GET /api/v3/tests/readings', 'GET /api/v3/understanding/readings',
    'GET /api/zones'];
  const BOARD_EDITS = ['POST /api/board-heights/save', 'POST /api/board-setup', 'POST /api/chip-legs-agree', 'POST /api/chip-number',
    'POST /api/component-name', 'POST /api/connections/correct', 'POST /api/corner-review', 'POST /api/corner-review/',
    'POST /api/pad-review', 'POST /api/part-confirm', 'POST /api/part-marking', 'POST /api/part-not-tested', 'POST /api/parts',
    'POST /api/pinout-orientation', 'POST /api/point-not-tested', 'POST /api/prepare-leg-review', 'POST /api/small-parts/classify', 'POST /api/small-parts/fix',
    'POST /api/test-plans/save', 'POST /api/v3/connections/', 'POST /api/v3/fault/repair', 'POST /api/v3/known-repairs', 'POST /api/v3/notes', 'POST /api/v3/tests'];
  const ROBOT_CALLS = ['POST /api/alignment', 'POST /api/app-verification', 'POST /api/board-run', 'POST /api/cell-settings',
    'POST /api/gantry/aim', 'POST /api/gantry/huntron', 'POST /api/gantry/needle-pad', 'POST /api/gantry/no-focus',
    'POST /api/golden-capture/carry-on', 'POST /api/golden-capture/continue', 'POST /api/golden-capture/retest-flat', 'POST /api/jobs', 'POST /api/jobs/', 'POST /api/landing-check', 'POST /api/laser-spots',
    'POST /api/lighting-preview', 'POST /api/measurements/reference', 'POST /api/measurements/start', 'POST /api/needle-tip',
    'POST /api/photograph', 'POST /api/photograph/use', 'POST /api/probe-check', 'POST /api/restart-now', 'POST /api/stop',
    'POST /api/test-plans/prepare', 'POST /api/test-plans/preview', 'POST /api/test-plans/verify', 'POST /api/v3/handmm',
    'POST /api/v3/job-check'];
  // V3's own click log goes to the cell's service; on the website it is let go without a word.
  const QUIET = ['POST /api/v3/clicks'];
  // Answers sent once per board (side '*') and once per side; anything else here is per side.
  const BOARD_WIDE = ['/api/v3/notes', '/api/v3/tests', '/api/v3/known-repairs', '/api/connections'];
  const OLD_RUN = 'A whole run record opens on the robot cell. Its readings are in the Results.';
  const IV_MESSAGE = 'Saved raw IV readings across all matching runs; reference acceptance is shown separately.';
  // Catch-up looks back this far: a row written just before the newest one seen may commit after it.
  // The live channel delivers changes a moment after it says it is connected (seen 2026-10-10: a change
  // in that moment waited for the safety pass), so a page catches up again READY_MS after connecting.
  const LOOK_BACK_MS = 5000, READY_MS = 3000, SAFETY_MS = 10000, CELL_STALE_MS = 10 * 60 * 1000;

  // Which list a call is in: the exact name, else the family it starts with.
  function listed(list, method, path) {
    const name = method + ' ' + path;
    return list.includes(name) || list.some(entry => entry.endsWith('/') && name.startsWith(entry) && name.length > entry.length);
  }
  function kindOf(method, path) {
    for (const [kind, list] of [['answered', ANSWERED], ['quiet', QUIET], ['cell', CELL_READS], ['edit', BOARD_EDITS], ['robot', ROBOT_CALLS]])
      if (listed(list, method, path)) return kind;
    return null;
  }
  function reasonOf(kind) { return kind === 'edit' ? EDIT_ONLY : kind === 'cell' ? CELL_ONLY : ROBOT_ONLY; }

  // ---- what the cell's service computes, done the same way here ---------------------------------
  function matchesQuery(row, query) {
    if (!query) return true;
    const label = String(row.label || '').toLowerCase();
    if (/^[0-9]+$/.test(query)) return (label.match(/[0-9]+/g) || []).some(n => Number(n) === Number(query));
    const alias = query.match(/^(tp|via|v)\s*([0-9]+)$/);
    if (alias) {
      const group = alias[1] === 'tp' ? 'test_point' : 'via', saved = label.match(/^(?:tp|via|v)\s*([0-9]+)$/);
      return row.group === group && !!saved && Number(saved[1]) === Number(alias[2]);
    }
    return ['label', 'group', 'component_id'].map(key => String(row[key] || '')).join(' ').toLowerCase().includes(query);
  }

  function overview(records, meta, params, board) {
    const side = params.get('side'), reference = params.get('reference_connection') || 'GND';
    const group = params.get('group') || 'test_point', groups = group === 'all' ? null : new Set(group.split(',').filter(Boolean));
    const traceFilter = params.get('trace_filter') || (params.get('flat_only') === 'true' ? 'flat' : 'all'), flatOnly = traceFilter === 'flat';
    // every=1: the whole side in one answer, as V3 reads it (the cell's service does the same).
    const every = ['1', 'true'].includes(params.get('every'));
    const offset = Number(params.get('offset') || 0), limit = every ? Infinity : Number(params.get('limit') || 25), q = params.get('q') || '';
    const query = q.trim().toLowerCase();
    const summary = {points_total: 0, points_recorded: 0, points_complete: 0, points_missing: 0, points_excluded: 0,
      accepted_points: 0, run_count: 0, flat_points: 0, nonflat_points: 0};
    const runs = new Set(), rows = [], matching = [];
    for (const record of [...records].sort((a, b) => a.ord - b.ord)) {
      if (groups && !groups.has(record.grp)) continue;
      const row = record.row, latest = row.latest, valid = !!(latest && latest.complete && latest.validation?.state === 'valid');
      const attempts = row.attempts || [], nonflat = valid && !row.flat_traces;
      summary.points_total += 1;
      summary.points_recorded += latest != null;
      summary.points_complete += valid;
      summary.points_missing += latest == null && !row.excluded;
      summary.points_excluded += !!row.excluded;
      summary.accepted_points += attempts.some(entry => entry.accepted_reference);
      summary.flat_points += !!row.flat_traces && record.eligible;
      summary.nonflat_points += nonflat;
      for (const entry of attempts) if (entry.source === 'measurement' && entry.run_id) runs.add(entry.run_id);
      if ((traceFilter === 'all' || (flatOnly ? row.flat_traces : nonflat)) && matchesQuery(row, query)) {
        rows.push(row);
        if (record.eligible) matching.push(row);
      }
    }
    summary.run_count = runs.size;
    return {board, side, tool: 'huntron', kind: 'iv', reference_connection: reference, group, q, flat_only: flatOnly,
      trace_filter: traceFilter, summary, total: rows.length, offset, limit: every ? rows.length : limit,
      matching_point_ids: matching.map(row => row.point_id), matching_count: matching.length,
      retest_settings: null, retest_blocker: ROBOT_ONLY, rows: rows.slice(offset, offset + limit),
      warnings: meta?.warnings || [], latest_capture: meta?.latest_capture || null, message: IV_MESSAGE};
  }

  function when(entry) { const at = Date.parse(entry.captured_at_utc); return Number.isNaN(at) ? -Infinity : at; }

  function point(stored, problems, params, board) {
    const side = params.get('side'), pointId = params.get('point_id') || '';
    const tool = params.get('tool') || 'huntron', kind = params.get('kind') || 'iv';
    const reference = params.get('reference_connection'), power = params.get('power_state');
    const runId = params.get('run_id'), sampleId = params.get('sample_id');
    if (!/^point-[0-9a-f]{32}$/.test(pointId)) throw new Error('Choose a saved permanent point identity, not its display number.');
    const fits = row => row.tool === tool && row.kind === kind && (reference == null || row.reference_connection === reference)
      && (power == null || row.power_state === power);
    const entries = stored.filter(fits).map(row => row.entry)
      .filter(entry => (runId == null || entry.run_id === runId) && (sampleId == null || entry.sample_id === sampleId))
      .sort((a, b) => when(b) - when(a) || String(b.sample_id || b.run_id || '').localeCompare(String(a.sample_id || a.run_id || '')));
    const latest = entries.find(entry => entry.has_reading) || null, reference_ = entries.find(entry => entry.accepted_reference) || null;
    const history = entries.map(entry => {
      const {reading, settings, point: saved, binding, ...rest} = entry;
      return {...rest, range_count: Array.isArray(reading?.ranges) ? reading.ranges.length : 0,
        mode_count: Array.isArray(reading?.modes) ? reading.modes.length : 0};
    });
    const upper = kind.toUpperCase();
    return {board, side, point_id: pointId, tool, kind, power_state: power ?? null, latest, reference: reference_, history,
      warnings: (problems || []).filter(fits).map(row => ({run_id: row.run_id, message: row.message})),
      message: latest ? 'Saved raw ' + upper + ' readings; reference acceptance is shown separately.'
        : ['mm', 'lcr'].includes(kind) ? 'No saved ' + upper + ' readings match this point and selected conditions.'
          : 'No saved IV traces match this permanent point identity.'};
  }

  // A side's saved clearance shows the shared photo only where the cell shows its own: a side with
  // no proved photo frame has none on the cell, and must say so here too (stand_site_audit, 2026-10-11).
  function clearance(saved, photo) { return saved.photo_url ? {...saved, photo_url: photo || null} : saved; }

  function withoutRunLinks(value) {
    // A finished capture opens its whole run on the cell; here its readings show in Results.
    if (Array.isArray(value)) return value.map(withoutRunLinks);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'measurement_run').map(([key, item]) => [key, withoutRunLinks(item)]));
  }

  if (typeof module !== 'undefined') {
    module.exports = {overview, point, matchesQuery, clearance, kindOf, ANSWERED, CELL_READS, BOARD_EDITS, ROBOT_CALLS, QUIET,
      ROBOT_ONLY, EDIT_ONLY, CELL_ONLY};
    return;
  }

  // ---- the shared copy, held in this tab ---------------------------------------------------------
  const C = window.TM5S_REMOTE_CONFIG, sb = window.supabase.createClient(C.url, C.anonKey), board = C.board;
  // A table's name in the website's home: the Tech KB's are tm5s_ prefixed (stand_sync HOMES, TM5S_WEBSITE_HOME).
  const T = name => (C.prefix || '') + name;
  // V3 opens another board or Home at this page (core.js go()), not at the cell's /board-view-v3.html.
  window.TM5S_PAGE = 'board.html';
  // V3 shows its own grey not-connected look here (core.js WEBSITE), not that a cell did not answer.
  window.TM5S_WEBSITE = true;
  // The side the address names opens (board_view_v3.WEBSITE_SIDE reads it as the page starts).
  window.TM5S_REMOTE_SIDE = C.side || null;
  const snaps = new Map(), rowSets = new Map(), readingSets = new Map(), cells = new Map();
  let newest = null, online = false, revision = C.revision, tool = null, refreshing = null, fresh = false;

  function seen(at) { if (at && (!newest || at > newest)) newest = at; }
  function fail(error) {
    const message = error?.message || String(error);
    if (/JWT|permission denied|not authenticated/i.test(message)) location.href = 'index.html?next=' + encodeURIComponent(location.pathname + location.search);
    return new Error(message);
  }
  function remember(map, key, load) {
    if (!map.has(key)) map.set(key, load().catch(error => { map.delete(key); throw fail(error); }));
    return map.get(key);
  }
  function snapshot(stand, side, path) {
    return remember(snaps, [stand, side, path].join('|'), async () => {
      const {data, error} = await sb.from(T('snapshots')).select('body,updated_at').eq('stand_id', stand).eq('side', side).eq('path', path).maybeSingle();
      if (error) throw error;
      seen(data?.updated_at);
      return data ? data.body : null;
    });
  }
  async function shared(stand, side, path, what) {
    const saved = await snapshot(stand, side, path);
    if (saved == null) throw new Error(what + ' has not been shared from a robot cell yet.');
    return saved;
  }
  function rows(side, reference) {
    return remember(rowSets, side + '|' + reference, async () => {
      // The first page says how many there are; the rest are read at once, not one after another.
      const read = (from, count) => sb.from(T('point_rows')).select('point_id,ord,grp,eligible,row,updated_at', count ? {count: 'exact'} : undefined)
        .eq('stand_id', board).eq('side', side).eq('reference_connection', reference).order('ord').range(from, from + 199);
      const first = await read(0, true);
      if (first.error) throw first.error;
      const rest = await Promise.all(Array.from({length: Math.max(0, Math.ceil((first.count || 0) / 200) - 1)}, (_, i) => read((i + 1) * 200)));
      const found = new Map();
      for (const page of [first, ...rest]) {
        if (page.error) throw page.error;
        for (const record of page.data) { found.set(record.point_id, record); seen(record.updated_at); }
      }
      return found;
    });
  }
  function readings(side, pointId) {
    return remember(readingSets, side + '|' + pointId, async () => {
      const {data, error} = await sb.from(T('readings')).select('tool,kind,reference_connection,power_state,entry,updated_at')
        .eq('stand_id', board).eq('side', side).eq('point_id', pointId);
      if (error) throw error;
      data.forEach(row => seen(row.updated_at));
      return data;
    });
  }

  function viewerTool(saved, side) {
    const base = tool || {tool: 'huntron', power_state: 'off', reference_connection: saved?.reference_connection || 'GND'};
    return {...base, run: null, board, side, id: 'website', state: 'selected', reference_choices: ['GND', 'VCC'],
      message: 'Your choice on this website only. It does not change the robot cell.'};
  }

  // The boards list for V3's board picker: the shared boards only, each side's photo the shared thumbnail.
  async function home() {
    const saved = await shared('*', '*', '/api/v3/home', 'The boards list');
    const {data: stands, error} = await sb.from(T('stands')).select('id,thumbnails');
    if (error) throw fail(error);
    const thumbs = Object.fromEntries((stands || []).map(row => [row.id, row.thumbnails || {}]));
    const names = [...new Set(Object.values(thumbs).flatMap(t => Object.values(t)))];
    const links = names.length ? await window.tm5sSignedLinks(sb, names) : {};
    const boards = (saved.boards || []).filter(b => thumbs[b.id]).map(b => ({...b, sides: Object.fromEntries(Object.entries(b.sides || {})
      .map(([side, row]) => [side, {...row, photo: row.photo ? (links[thumbs[b.id][side]] || null) : null}]))}));
    return {boards};
  }

  async function answer(method, path, params, body) {
    const side = params.get('side');
    if (method === 'POST') {
      if (path === '/api/verification-selection') return {selection: body.selection, saved: false};
      if (path === '/api/app-verification' && body.action === 'set_tool') {
        tool = {tool: body.tool, power_state: body.power_state || 'off', reference_connection: body.reference_connection || 'GND'};
        const saved = await snapshot(board, body.side, '/api/app-verification');
        return {run: withoutRunLinks(saved?.run ?? null), current_tool: viewerTool(saved?.current_tool, body.side)};
      }
      return null;
    }
    if (path === '/api/v3/home') return home();
    if (path === '/api/measurements') {
      if (params.get('run')) throw new Error(OLD_RUN);
      return shared(board, side, '/api/measurements', 'This side’s saved runs list');
    }
    if (path === '/api/measurements/overview') {
      if ((params.get('tool') || 'huntron') !== 'huntron' || (params.get('kind') || 'iv') !== 'iv') throw new Error('Saved signatures are available for the Huntron IV tool on this website.');
      const reference = params.get('reference_connection') || 'GND';
      const [records, meta] = await Promise.all([rows(side, reference), snapshot(board, side, 'overview:' + reference)]);
      return overview(records.values(), meta, params, board);
    }
    if (path === '/api/measurements/point') {
      const [stored, problems] = await Promise.all([readings(side, params.get('point_id')), snapshot(board, side, 'problems')]);
      return point(stored, problems, params, board);
    }
    if (path === '/api/golden-capture') return {run: withoutRunLinks((await snapshot(board, side, '/api/golden-capture'))?.run ?? null)};
    if (path === '/api/app-verification') {
      const saved = await snapshot(board, side, '/api/app-verification');
      return {run: withoutRunLinks(saved?.run ?? null), current_tool: viewerTool(saved?.current_tool, side)};
    }
    if (path === '/api/board-heights') {
      const saved = await shared(board, side, '/api/board-heights', 'This side’s saved needle clearance');
      // The cell names its own photo file; here the same side's photo is the shared copy on the page.
      // V3 draws it as the photograph's image; its address is the signed shared copy.
      const photo = document.querySelector('svg[data-side="' + side + '"] image')?.getAttribute('href') || null;
      return clearance(saved, saved.photo_url ? photo : null);
    }
    if (path === '/api/test-plans' && !params.get('plan')) return shared(board, side, '/api/test-plans', 'This side’s saved tests');
    if (path === '/api/test-plans') throw new Error(CELL_ONLY);
    if (BOARD_WIDE.includes(path)) return shared(board, '*', path, 'This board’s ' + path.split('/').pop().replace('-', ' '));
    // Per side: chip facts, chip places, nets, connections, the tests' point names.
    return shared(board, side, path, 'This side’s ' + path.split('/').pop().replace('-', ' '));
  }

  // A press the website refuses says why where the person is looking, not only in a panel's note.
  let flash = null;
  function refuse(text) {
    flash = {text, until: Date.now() + 6000};
    say();
    setTimeout(say, 6100);
  }

  const reply = (status, body) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
  const plainFetch = window.fetch.bind(window);
  // V3's one way to its service (api.js captures this fetch when it starts, after this file).
  window.fetch = async function (input, init) {
    const url = String(typeof input === 'string' ? input : (input && input.url) || '');
    const address = new URL(url, location.href), path = address.pathname;
    if (!path.startsWith('/api/')) return plainFetch(input, init);
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const kind = kindOf(method, path);
    if (kind === 'quiet') return reply(200, {});
    let body = null;
    try { body = method === 'POST' ? JSON.parse((init && init.body) || '{}') : null; } catch (error) { body = {}; }
    // The tool shown is this person's own choice on the website (as before): answered, not refused.
    const ownTool = path === '/api/app-verification' && body && body.action === 'set_tool';
    if (kind !== 'answered' && !ownTool) {
      if (kind === null) console.error('The website does not know the call ' + method + ' ' + path);
      const text = reasonOf(kind);
      // A press shows its refusal at once where the person looks; the page's own reads fill their place on the screen.
      if (method === 'POST') refuse(text);
      return reply(400, {code: 'website', message: text});
    }
    try {
      return reply(200, await answer(method, path, address.searchParams, body));
    } catch (error) {
      return reply(400, {code: 'website', message: (error && error.message) || String(error)});
    }
  };

  // ---- keeping current ---------------------------------------------------------------------------
  // V3 reads its answers when a screen opens; a change saved on a cell is held here at once and the line offers to show it.
  function changedHere() { fresh = true; say(); }

  function applySnapshot(record) {
    const key = [record.stand_id, record.side, record.path].join('|');
    if (snaps.has(key)) snaps.set(key, Promise.resolve(record.body));
    seen(record.updated_at);
  }
  async function applyRow(record) {
    const key = record.side + '|' + record.reference_connection;
    if (rowSets.has(key)) (await rowSets.get(key).catch(() => new Map())).set(record.point_id, record);
    seen(record.updated_at);
  }

  async function catchUp() {
    if (!newest) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const since = new Date(Date.parse(newest) - LOOK_BACK_MS).toISOString();
      let changed = false;
      const [rowsFound, snapsFound, readingsFound] = await Promise.all([
        sb.from(T('point_rows')).select('side,reference_connection,point_id,ord,grp,eligible,row,updated_at').eq('stand_id', board).gt('updated_at', since).limit(1000),
        sb.from(T('snapshots')).select('stand_id,side,path,body,updated_at').in('stand_id', [board, '*']).gt('updated_at', since).limit(1000),
        sb.from(T('readings')).select('side,point_id,updated_at').eq('stand_id', board).gt('updated_at', since).limit(1000)]);
      for (const found of [rowsFound, snapsFound, readingsFound]) if (found.error) throw fail(found.error);
      // The database answers at most 1,000 rows at once; a full answer may have left some out, so
      // the whole set is read again when next shown.
      if (rowsFound.data.length >= 1000) { rowSets.clear(); changed = true; rowsFound.data = []; }
      if (readingsFound.data.length >= 1000) { readingSets.clear(); changed = true; readingsFound.data = []; }
      if (snapsFound.data.length >= 1000) { snaps.clear(); changed = true; snapsFound.data = []; }
      for (const record of rowsFound.data) { await applyRow(record); changed = true; }
      for (const record of snapsFound.data) {
        const key = [record.stand_id, record.side, record.path].join('|');
        if (snaps.has(key) && JSON.stringify(record.body) !== JSON.stringify(await snaps.get(key).catch(() => null))) changed = true;
        applySnapshot(record);
      }
      for (const record of readingsFound.data) { readingSets.delete(record.side + '|' + record.point_id); seen(record.updated_at); changed = true; }
      if (changed) changedHere();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  let pending = null;
  function soon() { clearTimeout(pending); pending = setTimeout(() => catchUp().catch(() => {}), 250); }

  async function removed(table, old) {
    if (table === 'point_rows') {
      const key = old.side + '|' + old.reference_connection;
      if (rowSets.has(key)) (await rowSets.get(key).catch(() => new Map())).delete(old.point_id);
    }
    if (table === 'readings') readingSets.clear();
    changedHere();
  }

  // ---- the one line that says when this page is not current --------------------------------------
  const line = document.createElement('div');
  line.id = 'stand-freshness';
  line.setAttribute('role', 'status');
  line.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:12px;z-index:2147483001;max-width:calc(100vw - 32px);' +
    'padding:10px 14px;border-radius:8px;background:#302719;border:1px solid #a4772b;color:#f6c177;font:14px Arial,sans-serif;' +
    'display:none;align-items:center;gap:12px;box-shadow:0 8px 30px #0008';
  function say() {
    let text = '', action = null;
    if (flash && Date.now() < flash.until) text = flash.text;
    else if (revision !== C.revision) { text = 'A newer version of this board was published.'; action = ['Reload', () => location.reload()]; }
    else if (!online) text = 'Offline · reconnecting. Results may be out of date.';
    else if (fresh) { text = 'New results were saved on a robot cell.'; action = ['Show them', () => location.reload()]; }
    else {
      for (const cell of cells.values()) {
        if (Date.now() - Date.parse(cell.updated_at) > CELL_STALE_MS) continue;
        if (cell.message) { text = 'Cell ' + cell.id + ' cannot send results: ' + cell.message; break; }
        if (cell.pending > 0) { text = 'Cell ' + cell.id + ': ' + cell.pending + ' changes waiting to upload.'; break; }
      }
    }
    line.replaceChildren(document.createTextNode(text));
    if (action) {
      const button = document.createElement('button');
      button.textContent = action[0]; button.onclick = action[1];
      button.style.cssText = 'min-height:44px;padding:8px 14px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;font:inherit;cursor:pointer';
      line.append(button);
    }
    line.style.display = text ? 'flex' : 'none';
    // V3 puts a new document in place once it has unpacked: the line goes back on the page that shows.
    if (text && !line.isConnected && document.body) document.body.append(line);
  }

  function listen() {
    sb.from(T('cells')).select('*').then(({data}) => { (data || []).forEach(cell => cells.set(cell.id, cell)); say(); });
    sb.channel('stand-' + board)
      .on('postgres_changes', {event: '*', schema: 'public', table: T('point_rows'), filter: 'stand_id=eq.' + board},
        change => change.eventType === 'DELETE' ? removed('point_rows', change.old) : soon())
      .on('postgres_changes', {event: '*', schema: 'public', table: T('readings'), filter: 'stand_id=eq.' + board},
        change => change.eventType === 'DELETE' ? removed('readings', change.old) : soon())
      .on('postgres_changes', {event: '*', schema: 'public', table: T('snapshots'), filter: 'stand_id=eq.' + board}, soon)
      .on('postgres_changes', {event: '*', schema: 'public', table: T('snapshots'), filter: 'stand_id=eq.*'}, soon)
      .on('postgres_changes', {event: '*', schema: 'public', table: T('cells')}, change => {
        if (change.new?.id) cells.set(change.new.id, change.new);
        say();
      })
      .on('postgres_changes', {event: 'UPDATE', schema: 'public', table: T('stands'), filter: 'id=eq.' + board}, change => {
        if (change.new?.revision) revision = change.new.revision;
        say();
      })
      .subscribe(status => {
        const was = online;
        online = status === 'SUBSCRIBED';
        if (online && !was) { catchUp().catch(() => {}); setTimeout(() => catchUp().catch(() => {}), READY_MS); }
        say();
      });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUp().catch(() => {}); });
    // The browser knows a lost network before the live channel's heartbeat does.
    window.addEventListener('offline', () => { online = false; say(); });
    window.addEventListener('online', () => catchUp().then(() => { online = true; say(); }).catch(() => {}));
    setInterval(() => { if (!document.hidden) catchUp().catch(() => {}); say(); }, SAFETY_MS);
  }

  window.TM5S_REMOTE = {refuse, catchUp, kindOf, state: () => ({online, newest, revision})};
  listen();
})();
