import { showRanking } from './multiplayerRanking.js';
import { getShareOrigin } from './shareOrigin.js';
import { initSupabase } from '../lib/supabaseClient.js';
import { getDisplayName } from '../api/playerProfile.js';

const url = new URL(location.href);
const projection = url.searchParams.has('projection');
const token = new URLSearchParams(url.hash.slice(1)).get('token');
const requestedMode = url.searchParams.get('create');
const code = url.searchParams.get('code')?.trim().toUpperCase();
const letters = ['A', 'B', 'C', 'D'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const title = document.querySelector('#title');
const feedback = document.querySelector('#feedback');
const connection = document.querySelector('#connection');
const content = document.querySelector('#content');
const clock = document.querySelector('#clock');

const errors = {
  MP_NO_PUBLIC_NAME: 'Renseignez un nom public dans votre profil.',
  MP_AUTH_REQUIRED: 'Votre session a expiré. Reconnectez-vous pour reprendre la partie.',
  MP_FORBIDDEN: 'Ce compte ou ce lien ne donne pas accès à la partie.',
  MP_NOT_FOUND: 'Code ou lien invalide, ou partie expirée.',
  MP_FULL: 'La partie est pleine.',
  MP_INVALID_INPUT: 'Vérifiez les informations saisies.',
  MP_NOT_ENOUGH_QUESTIONS: 'Cette catégorie ne contient pas assez de questions compatibles. Choisissez une autre catégorie.',
  MP_NOT_ENOUGH_PLAYERS: 'Attendez que suffisamment de joueurs rejoignent le salon.',
  MP_INVALID_PHASE: 'Cette action est indisponible à cette étape de la partie.',
  MP_STALE_ROUND: 'La manche a changé.',
  MP_DEADLINE: 'Le temps de réponse est écoulé.',
};

let client;
let gameId = url.searchParams.get(projection ? 'projection' : 'game');
let resumeKey;
let busy = false;
let reading = false;
let stopped = false;
let connected = false;
let snapshot;
let signature;
let expiresAt;
let timer;
let projectionLink;
let publishedInvitation;
let publishingInvitation = false;
let invitationExpiryTimer;

function element(tag, text, parent = content) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function block(className, parent = content) {
  const node = element('div', '', parent);
  node.className = className;
  return node;
}

function button(label, action, parent = content) {
  const node = element('button', label, parent);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function page(params = {}) {
  const destination = new URL(url.pathname, url.origin);
  destination.search = new URLSearchParams(params);
  return destination;
}

async function rpc(name, args) {
  const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(8000));
  if (error) throw error;
  return data;
}

function showError(error) {
  feedback.textContent = errors[error.message] || 'Service indisponible. Réessayez.';
}

function openGame(id) {
  localStorage.setItem(resumeKey, id);
  location.assign(page({ game: id }));
}

function form(name) {
  const node = document.querySelector('#' + name + '-form').content.firstElementChild.cloneNode(true);
  content.append(node);
  return node;
}

function submit(node, action) {
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(node);
    const submitter = node.querySelector('button');
    submitter.disabled = true;
    feedback.textContent = '';
    try {
      await action(values);
    } catch (error) {
      showError(error);
      submitter.disabled = false;
    }
  });
}

function showSignIn() {
  element('p', 'Connectez-vous pour accéder à la partie.');
  for (const [provider, label] of [['google', 'Google'], ['facebook', 'Facebook']]) {
    button('Continuer avec ' + label, async () => {
      const buttons = [...content.querySelectorAll('button')];
      buttons.forEach((node) => { node.disabled = true; });
      const root = new URL('../index.html', url);
      sessionStorage.setItem('cbq.pendingDestination', url.pathname + url.search);
      sessionStorage.removeItem('cbq.pendingAction');
      feedback.textContent = 'Redirection vers ' + label + '…';
      try {
        const { error } = await client.auth.signInWithOAuth({ provider, options: { redirectTo: root.href } });
        if (error) throw error;
      } catch (error) {
        sessionStorage.removeItem('cbq.pendingDestination');
        showError(error);
        buttons.forEach((node) => { node.disabled = false; });
      }
    });
  }
}

async function showCreate() {
  title.textContent = 'Créer une partie';
  const node = form('create');
  const { mode, category, players } = node.elements;
  mode.value = requestedMode === 'room' ? 'room' : 'network';
  const setCapacity = () => {
    const room = mode.value === 'room';
    players.min = room ? '4' : '2';
    players.max = room ? '200' : '10';
    players.value = room ? '20' : '6';
  };
  mode.addEventListener('change', setCapacity);
  setCapacity();
  const submitter = node.querySelector('button');
  submitter.disabled = true;
  const { data, error } = await client.from('categories').select('id,name').order('name');
  if (error) throw error;
  data.forEach(({ id, name }) => category.add(new Option(name, id)));
  submitter.disabled = data.length === 0;
  if (data.length === 0) element('p', 'Aucune catégorie disponible.');
  submit(node, async (values) => {
    const game = await rpc('mp_create', {
      p_mode: values.get('mode'), p_category_id: values.get('category'),
      p_max_players: Number(values.get('players')),
    });
    openGame(game.game_id);
  });
}

async function showJoin(user) {
  title.textContent = 'Rejoindre une partie';
  if (!code) {
    document.body.classList.add('mp-code-entry');
    const node = form('code');
    const input = node.elements.code;
    const boxes = Array.from({ length: 10 }, () => element('span', '', node.querySelector('.mp-code-boxes')));
    input.addEventListener('input', () => {
      boxes.forEach((box, index) => { box.textContent = input.value[index]?.toUpperCase() ?? ''; });
    });
    input.dispatchEvent(new Event('input'));
    submit(node, (values) => location.assign(page({ code: values.get('code').toUpperCase() })));
    return;
  }
  element('p', 'Code de la partie ' + code);
  const invitation = await rpc('mp_invitation', { p_code: code });
  element('p', invitation.category).className = 'solo-quiz-category';
  element('p', 'Animateur · ' + (invitation.host_name ?? 'Nom privé'));
  const node = form('join');
  const { data } = await client.from('players').select('display_name').eq('user_id', user.id).maybeSingle();
  const nickname = String(data?.display_name || getDisplayName(user));
  node.elements.namedItem('name').value = nickname.includes('@') ? 'Joueur' : nickname.slice(0, 40);
  submit(node, async (values) => {
    const game = await rpc('mp_join', { p_code: code, p_name: values.get('name').trim(), p_avatar: values.get('avatar') });
    openGame(game.game_id);
  });
}

function refreshInvitation() {
  if (snapshot?.phase !== 'lobby') return;
  signature = null;
  render(snapshot, false);
}

function showLobby(state, host) {
  title.textContent = projection ? 'Projection · Salon' : host ? 'Ma partie à plusieurs'
    : state.mode === 'room' ? 'Vous avez rejoint la salle !' : 'Vous avez rejoint la partie !';
  if (!projection && state.category) element('p', state.category).className = 'solo-quiz-category';
  if (!projection && !host) element('p', 'Animateur · ' + (state.host_name ?? 'Nom privé'));
  element('p', host ? 'Invitez vos joueurs et animez la partie en direct.' : 'En attente du lancement de la partie par l’animateur.');
  const grid = block('mp-lobby');
  if (host) {
    const invitation = block('mp-card mp-invitation', grid);
    element('h2', 'Code de la partie', invitation);
    const joinPage = page({ code: state.code });
    const codeLine = block('mp-code-line', invitation);
    const codeText = element('span', state.code, codeLine);
    codeText.className = 'mp-code';
    button('Copier le code', async () => {
      try {
        await navigator.clipboard.writeText(state.code);
        feedback.textContent = 'Code copié.';
      } catch {
        feedback.textContent = 'Sélectionnez le code affiché pour le copier.';
      }
    }, codeLine);
    const join = element('a', 'Lien pour rejoindre', invitation);
    join.href = joinPage;
    const publicLink = element('input', '', invitation);
    publicLink.setAttribute('aria-label', 'Lien à envoyer');
    publicLink.readOnly = true;
    const currentLink = () => publishedInvitation?.code === state.code &&
      publishedInvitation.expiresAt > Date.now() ? publishedInvitation.url : joinPage.href;
    button('Copier le lien à envoyer', async () => {
      publicLink.value = currentLink();
      try {
        await navigator.clipboard.writeText(publicLink.value);
        feedback.textContent = 'Lien copié.';
      } catch {
        publicLink.focus();
        publicLink.select();
        feedback.textContent = 'Lien sélectionné. Copiez-le depuis le champ.';
      }
    }, invitation);
    const channels = block('mp-share-channels', invitation);
    const channelLinks = [
      ['Email', 'mailto:?subject=' + encodeURIComponent('Invitation Congo Brazza Quiz') + '&body='],
      ['WhatsApp', 'https://wa.me/?text='],
      ['Facebook', 'https://www.facebook.com/sharer/sharer.php?u='],
    ].map(([label, prefix]) => {
      const channel = element('a', label, channels);
      if (label !== 'Email') {
        channel.target = '_blank';
        channel.rel = 'noopener noreferrer';
      }
      channel.addEventListener('click', () => {
        channel.href = prefix + encodeURIComponent(currentLink());
      });
      return { channel, prefix };
    });
    function updateLinks() {
      publicLink.value = currentLink();
      for (const { channel, prefix } of channelLinks) {
        channel.href = prefix + encodeURIComponent(publicLink.value);
      }
    }
    updateLinks();
    const origin = getShareOrigin();
    if (origin && currentLink() === joinPage.href) {
      element('p', 'Publier un aperçu rend le code, la catégorie et le mode accessibles via le lien pendant une heure.', invitation);
      let includeName;
      if (state.host_name) {
        const label = element('label', '', invitation);
        label.className = 'mp-invitation-consent';
        includeName = element('input', '', label);
        includeName.type = 'checkbox';
        label.append(' Inclure mon nom public (' + state.host_name + ') dans l’aperçu');
      }
      const publish = button('Publier le lien avec aperçu', async () => {
        if (publishingInvitation) return;
        publishingInvitation = publish.disabled = true;
        try {
          const response = await fetch(origin + '/i', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              code: state.code, category: state.category, mode: state.mode,
              host_name: includeName?.checked ? state.host_name : null, consent: true,
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw new Error('Partage indisponible');
          const { token, expires_at } = await response.json();
          const expiry = Date.parse(expires_at);
          if (typeof token !== 'string' || !uuid.test(token) || !Number.isFinite(expiry) || expiry <= Date.now()) {
            throw new Error('Partage indisponible');
          }
          publishedInvitation = { code: state.code, url: origin + '/i/' + token, expiresAt: expiry };
          clearTimeout(invitationExpiryTimer);
          invitationExpiryTimer = setTimeout(refreshInvitation, expiry - Date.now());
          refreshInvitation();
          feedback.textContent = 'Lien avec aperçu prêt à partager.';
        } catch {
          feedback.textContent = 'Aperçu indisponible. Le lien direct reste disponible.';
        } finally {
          publishingInvitation = publish.disabled = false;
        }
      }, invitation);
    }
    if (state.host_name) {
      button(state.share_host_name ? 'Masquer mon nom dans le salon' : 'Afficher mon nom dans le salon',
        () => mutate('mp_share_host_name', { p_visible: !state.share_host_name }), invitation);
    }
    const canvas = element('canvas', 'QR du lien de participation', invitation);
    import('https://cdn.jsdelivr.net/npm/qrcode@1.5.4/+esm')
      .then(({ default: qr }) => qr.toCanvas(canvas, joinPage.href, { width: 200 }))
      .catch(() => canvas.replaceWith(document.createTextNode('QR indisponible. Le lien de participation est affiché.')));
    const rules = block('mp-card', grid);
    element('h2', 'Règles de la partie', rules);
    const details = block('mp-rules', rules);
    for (const [label, value] of [
      ['Mode', state.mode === 'room' ? 'Salle' : 'Réseau'],
      ['Questions', state.question_count],
      ['Score', '1 point par bonne réponse'],
      ['Joueurs', state.players.length],
    ]) {
      const tile = block('mp-rule', details);
      element('span', label, tile);
      element('strong', value, tile);
    }
  }
  if (state.players) {
    const roster = block('mp-card mp-roster', grid);
    element('h2', 'Joueurs dans la partie (' + state.players.length + ')', roster);
    const list = element('ul', '', roster);
    state.players.forEach((player) => element('li', playerName(player), list));
    if (!state.players.length) element('p', 'Aucun joueur connecté pour le moment.', roster);
  }
  if (host) {
    const actions = block('mp-card mp-actions', grid);
    element('h2', 'Actions', actions);
    button('Démarrer la partie', () => mutate('mp_start'), actions);
    return actions;
  }
  const waiting = block('mp-card mp-waiting', grid);
  element('h2', 'En attente', waiting);
  element('p', 'La partie n’a pas encore commencé.', waiting);
}

function playerName(player) {
  return [player.avatar, player.name].filter(Boolean).join(' ');
}

function showQuestion(state, player) {
  if (state.question) {
    element('h2', state.question.text).className = 'quiz-question-text';
    if (state.question.image) {
      try {
        const source = new URL(state.question.image, new URL('../', url));
        if (['http:', 'https:'].includes(source.protocol)) {
          const image = element('img', '');
          image.alt = 'Illustration de la question';
          image.src = source.href;
        }
      } catch {
        // A missing illustration leaves the question playable.
      }
    }
  }
  const choices = element('div', '');
  choices.className = 'mp-choices';
  for (const letter of player ? state.choice_ids : letters) {
    const label = state.question?.choices[letter];
    const active = player && state.phase === 'question';
    const option = active
      ? button('', () => mutate('mp_answer', { p_round: state.round, p_choice: letter }), choices)
      : element('p', '', choices);
    if (active) option.dataset.answer = letter;
    option.className = 'quiz-option-btn';
    element('span', letter, option).className = 'quiz-option-index';
    if (label) element('span', ' ' + label, option).className = 'quiz-option-text';
  }
}

const votePercent = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

function showChart(bars, parent, votes = false) {
  const chart = element('ul', '', parent);
  chart.className = votes ? 'mp-chart mp-votes' : 'mp-chart mp-chart-percent';
  chart.setAttribute('aria-label', votes ? 'Votes par choix' : 'Pourcentage de bonnes réponses par question');
  if (!votes) chart.tabIndex = 0;
  for (const { label, percent, correct, detail } of bars) {
    const bar = element('li', '', chart);
    element('strong', label, bar);
    const track = block('mp-track', bar);
    const fill = block(correct ? 'mp-fill mp-correct' : 'mp-fill', track);
    fill.style.setProperty('--height', percent + '%');
    const text = votes ? votePercent.format(percent) + ' %' : percent + '%';
    const value = element('span', text, bar);
    if (votes) {
      if (correct) bar.className = 'mp-right-choice';
      bar.setAttribute('aria-label', [label, detail, text, correct ? 'correct' : ''].filter(Boolean).join(', '));
    }
    value.title = detail;
  }
}

function showResults(state) {
  const { result } = state;
  if (state.phase !== 'finished') {
    const { correct_choice: choice, distribution } = result;
    const answer = element('p', '', content);
    answer.className = 'mp-answer';
    element('span', '✓', answer).setAttribute('aria-hidden', 'true');
    answer.append(state.question.choices[choice]);
    const votes = letters.reduce((sum, letter) => sum + distribution[letter], 0);
    showChart(letters.map(letter => ({
      label: letter,
      percent: votes ? 100 * distribution[letter] / votes : 0,
      correct: letter === choice,
      detail: state.question.choices[letter],
    })), content, true);
    showRanking(content, state);
    return;
  }

  const results = block('mp-dashboard');
  showRanking(results, state);
  const card = block('mp-card solo-quiz-card', results);
  element('h2', 'Réponses aux questions', card);
  const statistics = result.question_stats ?? [];
  const bars = statistics.map(({ round, distribution, correct_choice, unanswered }) => {
    const answered = Object.values(distribution).reduce((total, count) => total + count, 0);
    const correct = distribution[correct_choice];
    const total = answered + unanswered;
    const percent = total ? Math.round(100 * correct / total) : 0;
    return {
      label: 'Q' + round, percent, correct: percent >= 50,
      detail: correct + ' bonnes réponses sur ' + answered + ' réponses données, ' + unanswered + ' sans réponse',
    };
  });
  if (bars.length) showChart(bars, card);
  else element('p', 'Aucune statistique disponible.', card);
}

function showHostControls(state, parent) {
  if (state.mode === 'room' && state.phase !== 'finished') {
    button(projectionLink ? 'Rouvrir la projection' : 'Ouvrir la projection', async () => {
      const screen = window.open('about:blank', '_blank');
      if (!screen) {
        feedback.textContent = 'Autorisez l’ouverture d’une fenêtre pour la projection.';
        return;
      }
      screen.opener = null;
      if (!projectionLink) {
        const link = await mutate('mp_projection_link');
        if (link) {
          projectionLink = page({ projection: gameId });
          projectionLink.hash = new URLSearchParams({ token: link.token }).toString();
        }
      }
      if (projectionLink) screen.location.replace(projectionLink);
      else screen.close();
    }, parent);
  }
  if (state.phase === 'results') {
    button(state.round === state.question_count ? 'Afficher le classement final' : 'Question suivante',
      () => mutate('mp_next', { p_round: state.round }), parent);
  }
  button('Fermer la partie', async () => {
    if (window.confirm('Fermer la partie pour tous les participants ?') && await mutate('mp_close')) {
      localStorage.removeItem(resumeKey);
      location.assign(page());
    }
  }, parent).className = 'mp-close';
}

function render(state, syncClock = true) {
  const { server_now, deadline, ...display } = state;
  if (syncClock) {
    expiresAt = deadline ? performance.now() + (Date.parse(deadline) - Date.parse(server_now)) : 0;
  }
  snapshot = state;
  const nextSignature = JSON.stringify(display);
  if (signature === nextSignature) return;
  signature = nextSignature;
  feedback.textContent = '';
  content.replaceChildren();
  content.classList.remove('solo-quiz-card');
  const host = Boolean(state.code);
  const player = !host && !projection;
  const pad = player && state.mode === 'room';
  document.body.classList.toggle('mp-pad', pad && state.phase !== 'lobby');
  document.querySelector('#navigation').hidden = projection || (pad && state.phase !== 'lobby');
  document.body.dataset.phase = state.phase;
  const actions = state.phase === 'lobby' ? showLobby(state, host) : undefined;
  if (state.phase === 'question') {
    title.textContent = 'Question ' + state.round + ' / ' + state.question_count;
    if (!pad && state.category) element('p', state.category).className = 'solo-quiz-category';
    const progress = element('progress', '');
    progress.className = 'solo-quiz-progress';
    content.classList.toggle('solo-quiz-card', !pad);
    progress.max = state.question_count;
    progress.value = state.round;
    progress.setAttribute('aria-label', 'Progression dans la partie');
    if (player && state.answered) {
      const card = block('mp-card mp-confirmation');
      element('span', '✓', card).setAttribute('aria-hidden', 'true');
      element('h2', 'Réponse enregistrée.', card).setAttribute('role', 'status');
      element('p', 'Vous ne pouvez plus changer votre réponse.', card);
      if (state.question) element('p', state.question.text, card).className = 'mp-confirmed-question';
      element('p', pad ? 'Suivez la partie sur l’écran de projection.' : 'En attente des autres joueurs…', card);
    } else {
      showQuestion(state, player);
    }
  }
  if (state.phase === 'results' || state.phase === 'finished') {
    title.textContent = state.phase === 'finished' ? (pad ? 'Partie terminée' : 'Classement final') : (pad ? 'Manche terminée' : 'Correction · Question ' + state.round);
    if (pad && state.phase === 'results') element('p', 'Attendez la suite sur l’écran de projection.');
    if (pad && state.phase === 'finished') element('p', 'Le classement est affiché sur la projection.');
    if (!pad && state.result) showResults(state);
  }
  if (host) showHostControls(state, actions);
  if (projection && document.fullscreenEnabled) {
    button('Basculer en plein écran', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        feedback.textContent = 'Le navigateur n’a pas activé le plein écran.';
      }
    }).className = 'mp-fullscreen';
  }
}

function tick() {
  clock.hidden = snapshot?.phase !== 'question';
  const seconds = Math.max(0, Math.ceil((expiresAt - performance.now()) / 1000));
  if (!clock.hidden) clock.textContent = seconds ? 'Temps restant · ' + seconds + ' s' : 'Temps écoulé';
  content.querySelectorAll('[data-answer]').forEach((answer) => {
    answer.disabled = !connected || busy || snapshot.answered || seconds === 0;
  });
}

async function readState() {
  if (reading || busy || stopped) return;
  reading = true;
  try {
    const args = { p_game_id: gameId };
    const state = projection
      ? await rpc('mp_projection', { ...args, p_token: token })
      : await rpc('mp_state', args);
    if (stopped) return;
    connected = true;
    if (resumeKey && localStorage.getItem(resumeKey) !== gameId) localStorage.setItem(resumeKey, gameId);
    connection.textContent = '';
    render(state);
  } catch (error) {
    connected = false;
    if (['MP_NOT_FOUND', 'MP_FORBIDDEN', 'MP_AUTH_REQUIRED'].includes(error.message)) {
      stopped = true;
      snapshot = null;
      content.replaceChildren();
      content.classList.remove('solo-quiz-card');
      if (resumeKey && localStorage.getItem(resumeKey) === gameId && error.message !== 'MP_AUTH_REQUIRED') {
        localStorage.removeItem(resumeKey);
      }
      connection.textContent = '';
      showError(error);
      if (error.message === 'MP_AUTH_REQUIRED') showSignIn();
    } else {
      connection.textContent = 'Connexion interrompue. Reconnexion en cours…';
    }
  } finally {
    reading = false;
    tick();
    if (!stopped) timer = setTimeout(readState, 1000);
  }
}

async function mutate(name, extra = {}) {
  if (busy || !connected || stopped) return;
  busy = true;
  clearTimeout(timer);
  tick();
  // Let an in-flight read finish before changing server state.
  while (reading) await new Promise((resolve) => setTimeout(resolve, 25));
  clearTimeout(timer);
  try {
    if (stopped || !connected) return;
    const result = await rpc(name, { p_game_id: gameId, ...extra });
    if (name === 'mp_answer' && result.accepted) render({ ...snapshot, answered: true }, false);
    return result;
  } catch (error) {
    if (error.message !== 'MP_ALREADY_ANSWERED') showError(error);
  } finally {
    busy = false;
    if (name !== 'mp_close') await readState();
    else timer = setTimeout(readState, 1000);
    tick();
  }
}

async function initialise() {
  if (projection) {
    document.body.classList.add('mp-projection');
    document.querySelector('#navigation').hidden = true;
    title.textContent = 'Projection';
  }
  if ((gameId && !uuid.test(gameId)) || (projection && (!gameId || !token)) || (code && !/^[A-F0-9]{10}$/.test(code))) {
    connection.textContent = '';
    showError({ message: 'MP_NOT_FOUND' });
    return;
  }
  const enteringCode = !projection && !gameId && !requestedMode && !code;
  if (enteringCode) await showJoin();
  connection.textContent = '';
  client = await initSupabase(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
  if (projection) return readState();

  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const user = data.session?.user;
  if (user) {
    resumeKey = 'cbq.multiplayer.' + user.id;
    client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') location.reload();
    });
  }
  if (enteringCode) {
    const saved = user && localStorage.getItem(resumeKey);
    if (saved && uuid.test(saved)) {
      const link = element('a', 'Reprendre votre dernière partie');
      link.href = page({ game: saved });
    }
  } else if (!user) {
    if (code) element('p', 'Code de la partie ' + code);
    showSignIn();
  } else if (gameId) {
    return readState();
  } else if (requestedMode) {
    await showCreate();
  } else {
    await showJoin(user);
  }
}

setInterval(tick, 200);
initialise().catch((error) => {
  connection.textContent = '';
  showError(error);
});
