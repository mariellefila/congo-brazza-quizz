/*
 * DB integration only. Start a newly initialized, socket-only PostgreSQL
 * cluster and set MP_TEST_SOCKET to its private socket directory.
 */
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { Client } = require('pg');

const socket = process.env.MP_TEST_SOCKET;
assert.ok(socket?.startsWith('/tmp/'), 'Use a disposable local PostgreSQL socket under /tmp');
const owner = process.env.MP_TEST_OWNER || 'postgres';
const clients = [];
const ids = Array.from({ length: 7 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);

async function connect() {
  const client = new Client({ host: socket, user: owner, database: 'postgres', port: 5432 });
  await client.connect();
  clients.push(client);
  return client;
}

async function value(client, sql, args) {
  return (await client.query(sql, args)).rows[0].value;
}

async function actor(role, user) {
  const client = await connect();
  await client.query(`set role ${role}`);
  if (user) await client.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  return client;
}

function rpc(client, name, ...args) {
  return value(client, `select public.mp_${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as value`, args);
}

async function run() {
  const admin = await connect();
  assert.equal(await value(admin, 'select inet_server_addr() as value'), null);
  assert.equal(await value(admin, "select to_regclass('public.questions') as value"), null);
  await admin.query(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
  `);
  const migrations = join(__dirname, '../migrations');
  const files = readdirSync(migrations).filter(file => file.endsWith('.sql'));
  const baseline = '20260811_init_schema.sql';
  await admin.query(readFileSync(join(migrations, baseline), 'utf8'));
  // An older import can predate the NOT VALID constraints.
  await admin.query(`
    insert into public.categories (id,name,slug) values ('con5','CON-5 test','con5');
    insert into public.questions (id,category_id,question,options,answer) values
      ('con5-1','con5','Test one','["one","two","three","four"]','one'),
      ('con5-2','con5','Test two','["one","two","three","four"]','two'),
      ('con5-bad','con5','Malformed options','{}','two');
  `);
  const fixedRules = files.find(file => file.endsWith('_multiplayer_fixed_rules.sql'));
  assert.ok(fixedRules, 'Migration des règles multijoueur introuvable');
  for (const file of files.filter(file => file !== baseline && file < fixedRules && !file.endsWith('_storage.sql')).sort()) {
    await admin.query(readFileSync(join(migrations, file), 'utf8'));
  }
  await admin.query('insert into auth.users select unnest($1::uuid[])', [ids]);

  const anon = await actor('anon');
  const service = await actor('service_role');
  const [host, first, second, third, fourth, extra] = await Promise.all(
    ids.slice(0, 6).map(id => actor('authenticated', id))
  );
  for (const role of [anon, first]) {
    assert.equal(await value(role, "select answer as value from public.questions where id = 'con5-1'"), 'one');
    await assert.rejects(role.query('select * from multiplayer.rounds'), /permission denied/);
  }
  console.log('PASS solo catalogue exposes the answer to both API roles; private rounds denied');

  await assert.rejects(rpc(anon, 'create', 'room', 'con5', 2, 5, 4), /permission denied/);
  await assert.rejects(rpc(host, 'create', 'room', 'con5', 3, 5, 4), /MP_NOT_ENOUGH_QUESTIONS/);
  const { game_id: game, code } = await rpc(host, 'create', 'room', 'con5', 2, 5, 4);
  const network = await rpc(host, 'create', 'network', 'con5', 1, 5, 2);
  const other = await rpc(host, 'create', 'network', 'con5', 1, 5, 2);
  for (const file of files.filter(file => file >= fixedRules && !file.endsWith('_storage.sql')).sort()) {
    await admin.query(readFileSync(join(migrations, file), 'utf8'));
  }
  await assert.rejects(rpc(host, 'start', game), /MP_NOT_ENOUGH_PLAYERS/);
  await assert.rejects(rpc(host, 'join', code, 'Host'), /MP_FORBIDDEN/);
  await assert.rejects(rpc(extra, 'state', game), /MP_FORBIDDEN/);
  for (const [i, client] of [first, second, third].entries()) await rpc(client, 'join', code, `Player ${i}`);
  const seats = await Promise.allSettled([rpc(fourth, 'join', code, 'Fourth'), rpc(extra, 'join', code, 'Extra')]);
  assert.equal(seats.filter(seat => seat.status === 'fulfilled').length, 1);
  assert.match(seats.find(seat => seat.status === 'rejected').reason.message, /MP_FULL/);
  const last = seats[0].status === 'fulfilled' ? fourth : extra;
  const outsider = last === fourth ? extra : fourth;
  const lobby = await rpc(first, 'state', game);
  assert.deepEqual(lobby.players, (await rpc(host, 'state', game)).players);
  assert.equal(lobby.players.length, 4);
  for (const player of lobby.players) assert.deepEqual(Object.keys(player).sort(), ['avatar', 'name']);
  await assert.rejects(rpc(outsider, 'state', game), /MP_FORBIDDEN/);
  await assert.rejects(rpc(first, 'start', game), /MP_FORBIDDEN/);

  const old = await rpc(host, 'projection_link', game);
  const { token } = await rpc(host, 'projection_link', game);
  await assert.rejects(rpc(anon, 'projection', game, old.token), /MP_FORBIDDEN/);
  const projectedLobby = await rpc(anon, 'projection', game, token);
  assert.equal(projectedLobby.phase, 'lobby');
  assert.ok(!('players' in projectedLobby));
  await assert.rejects(rpc(anon, 'next', game, 1), /permission denied/);
  await assert.rejects(rpc(anon, 'answer', game, 1, 'A'), /permission denied/);
  await rpc(host, 'start', game);
  assert.equal((await rpc(first, 'join', code.toLowerCase(), null)).game_id, game);
  await assert.rejects(rpc(outsider, 'answer', game, 1, 'A'), /MP_FORBIDDEN/);
  await assert.rejects(rpc(first, 'next', game, 1), /MP_FORBIDDEN/);
  const screen = await rpc(anon, 'projection', game, token);
  const pad = await rpc(first, 'state', game);
  assert.deepEqual(pad.choice_ids, ['A', 'B', 'C', 'D']);
  assert.ok(!('question' in pad) && !('result' in pad) && !('players' in pad));
  assert.equal(Object.keys(screen.question.choices).length, 4);
  assert.ok(!('result' in screen));
  assert.equal(Date.parse(screen.deadline) - Date.parse(screen.server_now) <= 5000, true);

  const correct = await value(admin,
    'select correct_choice as value from multiplayer.rounds where game_id = $1 and number = 1', [game]);
  const wrong = ['A', 'B', 'C', 'D'].find(choice => choice !== correct);
  const firstRetry = await actor('authenticated', ids[1]);
  const attempts = await Promise.allSettled([
    rpc(first, 'answer', game, 1, correct), rpc(firstRetry, 'answer', game, 1, correct)
  ]);
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
  assert.match(attempts.find(attempt => attempt.status === 'rejected').reason.message, /MP_ALREADY_ANSWERED/);
  await Promise.all([rpc(second, 'answer', game, 1, correct),
    rpc(third, 'answer', game, 1, wrong), rpc(last, 'answer', game, 1, wrong)]);
  assert.equal((await rpc(first, 'state', game)).answered, true);
  assert.equal((await rpc(anon, 'projection', game, token)).phase, 'question');
  await assert.rejects(rpc(host, 'next', game, 1), /MP_INVALID_PHASE/);
  await admin.query('select pg_sleep(5.1)');
  const results = await rpc(anon, 'projection', game, token);
  assert.equal(results.phase, 'results');
  assert.ok(!('question_stats' in results.result));
  assert.equal(results.result.correct_choice, correct);
  assert.equal(results.result.distribution[correct], 2);
  assert.equal(results.result.distribution[wrong], 2);
  assert.deepEqual(results.result.ranking.map(entry => [entry.score, entry.rank]), [[1,1],[1,1],[0,3],[0,3]]);
  assert.ok(results.result.ranking.every(entry => entry.total_time_ms === null));
  assert.ok(!('result' in await rpc(first, 'state', game)));
  await assert.rejects(rpc(first, 'answer', game, 1, wrong), /MP_DEADLINE/);
  console.log('PASS room roles, projection renewal, reconnect, concurrent quota and response, full deadline, rank');

  await rpc(host, 'next', game, 1);
  await assert.rejects(rpc(host, 'next', game, 1), /MP_STALE_ROUND/);
  await assert.rejects(rpc(first, 'answer', game, 1, correct), /MP_STALE_ROUND/);
  await admin.query('select pg_sleep(5.1)');
  await rpc(host, 'next', game, 2);
  const finished = await rpc(anon, 'projection', game, token);
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.result.unanswered, 4);
  assert.deepEqual(finished.result.question_stats, [
    { round: 1, correct_choice: correct, distribution: results.result.distribution, unanswered: 0 },
    { round: 2, correct_choice: finished.result.correct_choice, distribution: { A: 0, B: 0, C: 0, D: 0 }, unanswered: 4 }
  ]);
  assert.deepEqual((await rpc(host, 'state', game)).result, finished.result);
  const finishedPad = await rpc(first, 'state', game);
  assert.ok(!('question' in finishedPad) && !('result' in finishedPad));
  assert.deepEqual(finished.result.ranking.map(entry => entry.score), [1,1,0,0]);
  await rpc(host, 'close', game);
  assert.equal(await value(admin, 'select count(*)::int as value from multiplayer.responses'), 0);
  await assert.rejects(rpc(anon, 'projection', game, token), /MP_NOT_FOUND/);

  assert.notEqual(network.code, other.code);
  await assert.rejects(rpc(host, 'projection_link', network.game_id), /MP_FORBIDDEN/);
  await rpc(first, 'join', network.code, 'First');
  await rpc(second, 'join', network.code, 'Second');
  assert.deepEqual((await rpc(first, 'state', network.game_id)).players, [
    { name: 'First', avatar: null }, { name: 'Second', avatar: null }
  ]);
  await rpc(host, 'start', network.game_id);
  const phone = await rpc(first, 'state', network.game_id);
  assert.ok(phone.question.text.startsWith('Test') && !('result' in phone));
  await assert.rejects(rpc(first, 'answer', other.game_id, 1, 'A'), /MP_FORBIDDEN/);
  await assert.rejects(rpc(first, 'purge_expired'), /permission denied/);
  await admin.query("update multiplayer.sessions set expires_at = clock_timestamp() where id = $1", [other.game_id]);
  await assert.rejects(rpc(host, 'state', other.game_id), /MP_NOT_FOUND/);
  assert.equal(Number(await rpc(service, 'purge_expired')), 1);
  assert.equal((await rpc(first, 'state', network.game_id)).phase, 'question');
  await admin.query('select pg_sleep(5.1)');
  // Same rank, name and avatar. Only the authenticated member can identify their own row.
  await admin.query("update multiplayer.members set name = 'Alex' where game_id = $1", [network.game_id]);
  for (const [client, expected] of [[first, [true, false]], [second, [false, true]], [host, [false, false]]]) {
    const { result } = await rpc(client, 'state', network.game_id);
    assert.deepEqual(result.ranking.map(row => Boolean(row.is_self)), expected);
    assert.ok(result.ranking.every(row => row.rank === 1 && !('user_id' in row)));
  }
  await rpc(host, 'next', network.game_id, 1);
  const networkFinished = await rpc(first, 'state', network.game_id);
  assert.equal(networkFinished.result.ranking[0].is_self, true);
  assert.equal(networkFinished.result.question_stats.length, 1);
  assert.equal(networkFinished.result.question_stats[0].unanswered, 2);
  console.log('PASS network visibility, isolation, final result, cascading close, service-only expiry cleanup');

  await assert.rejects(rpc(host, 'create', 'network', 'con5', 2), /MP_NOT_ENOUGH_QUESTIONS/);
  await admin.query(`
    insert into public.questions (id,category_id,question,options,answer,explanation_source)
    select 'timed-' || i, 'con5', 'Timed ' || i, '["one","two","three","four"]', 'one', 'Source'
    from generate_series(1,10) i;
  `);
  const timed = await rpc(host, 'create', 'room', 'con5', 1, 5, 4);
  const settings = await value(admin,
    'select jsonb_build_array(question_count,seconds,timed_ranking) as value from multiplayer.sessions where id = $1',
    [timed.game_id]);
  assert.deepEqual(settings, [10, 20, true]);
  await assert.rejects(rpc(anon, 'invitation', timed.code), /permission denied/);
  await assert.rejects(rpc(service, 'invitation', timed.code), /permission denied/);
  assert.deepEqual(await rpc(first, 'invitation', timed.code),
    { mode: 'room', category: 'CON-5 test', host_name: null });
  await admin.query("insert into public.players (user_id,display_name) values ($1,'Guide DEV')", [ids[0]]);
  await assert.rejects(rpc(first, 'share_host_name', timed.game_id, true), /MP_FORBIDDEN/);
  await rpc(host, 'share_host_name', timed.game_id, true);
  assert.equal((await rpc(first, 'invitation', timed.code)).host_name, 'Guide DEV');
  await rpc(host, 'share_host_name', timed.game_id, false);
  assert.equal((await rpc(first, 'invitation', timed.code)).host_name, null);
  await assert.rejects(rpc(first, 'join', timed.code, 'First', 'invalid'), /MP_INVALID_INPUT/);
  for (const [member, name] of [[first, 'First'], [second, 'Second'], [third, 'Third'], [fourth, 'Fourth']]) {
    await rpc(member, 'join', timed.code, name, '🦁');
  }
  assert.equal((await rpc(first, 'state', timed.game_id)).players[0].avatar, '🦁');
  const projection = await rpc(host, 'projection_link', timed.game_id);
  await rpc(host, 'start', timed.game_id);
  const round = await value(admin,
    'select to_jsonb(r) as value from multiplayer.rounds r where game_id = $1 and number = 1', [timed.game_id]);
  assert.ok(round.started_at);
  const reading = await rpc(anon, 'projection', timed.game_id, projection.token);
  assert.equal(Date.parse(reading.deadline), Date.parse(round.started_at) + 20000);
  assert.ok(!('result' in reading));
  const incorrect = ['A', 'B', 'C', 'D'].find(choice => choice !== round.correct_choice);
  await rpc(first, 'answer', timed.game_id, 1, round.correct_choice);
  await rpc(second, 'answer', timed.game_id, 1, round.correct_choice);
  await rpc(third, 'answer', timed.game_id, 1, incorrect);
  const recorded = await value(admin, 'select response_time_ms as value from multiplayer.responses where game_id = $1 limit 1',
    [timed.game_id]);
  assert.ok(recorded >= 0 && recorded < 20000);
  await assert.rejects(rpc(first, 'answer', timed.game_id, 1, incorrect), /MP_ALREADY_ANSWERED/);

  // Deterministic isolated fixture for tie cases and score priority. The RPC above records live timing.
  await admin.query(`update multiplayer.responses set response_time_ms =
    case when user_id = $2 then 12 else 19000 end where game_id = $1`, [timed.game_id, ids[3]]);
  await admin.query('update multiplayer.sessions set deadline = clock_timestamp() where id = $1', [timed.game_id]);
  await assert.rejects(rpc(fourth, 'answer', timed.game_id, 1, incorrect), /MP_DEADLINE/);
  const standings = (await rpc(anon, 'projection', timed.game_id, projection.token)).result.ranking;
  assert.ok(standings.every(row => !('is_self' in row) && !('user_id' in row)));
  assert.deepEqual(standings.map(({ score, total_time_ms, rank }) => [score, total_time_ms, rank]),
    [[1,19000,1],[1,19000,1],[0,12,3],[0,20000,4]]);
  await admin.query('update multiplayer.responses set response_time_ms = 18000 where game_id = $1 and user_id = $2',
    [timed.game_id, ids[2]]);
  const separated = (await rpc(host, 'state', timed.game_id)).result.ranking;
  assert.deepEqual(separated.map(({ name, rank }) => [name, rank]),
    [['Second',1],['First',2],['Third',3],['Fourth',4]]);
  await admin.query('update multiplayer.sessions set expires_at = clock_timestamp() where id = $1', [timed.game_id]);
  await assert.rejects(rpc(first, 'invitation', timed.code), /MP_NOT_FOUND/);
  console.log('PASS fixed rules, consent, invitation permissions and expiration, avatars, server timing, points, ties and missing answers');

}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => Promise.all(clients.map(client => client.end())));
