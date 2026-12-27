// One renderer for corrections and final results, including the public projection.
function add(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}

const seconds = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });

function avatar(parent, player) {
  const picture = add(parent, 'span', 'mp-face');
  picture.setAttribute('aria-hidden', 'true');
  // The multiplayer contract carries a chosen symbol, never a private profile URL.
  const initials = player.name.trim().split(/\s+/u).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase('fr');
  const symbol = ['⭐', '🦁', '🦋', '🌴', '🎵'].includes(player.avatar);
  picture.textContent = symbol ? player.avatar : initials || '?';
  if (!symbol) picture.classList.add('mp-initials');
}

function score(parent, player) {
  add(parent, 'strong', 'mp-points', player.score + (player.score > 1 ? ' pts' : ' pt'));
  if (player.total_time_ms != null) {
    add(parent, 'span', 'mp-duration', seconds.format(player.total_time_ms / 1000) + ' s');
  }
}

function showPodium(parent, ranking) {
  const podium = add(parent, 'ol', 'mp-podium');
  podium.setAttribute('aria-label', 'Podium');
  // Keep the server order in the DOM. Tied players occupy equally high steps.
  const leaders = ranking.slice(0, 3);
  for (const player of leaders) {
    const place = add(podium, 'li', 'mp-place-' + player.rank);
    place.value = player.rank;
    avatar(place, player);
    add(place, 'strong', 'mp-leader-name', player.name);
    score(place, player);
    add(place, 'span', 'mp-step', player.rank);
  }
  if (ranking.length > 3 && ranking[3].rank === leaders[2].rank) {
    add(parent, 'p', 'mp-tie-note', 'Tous les ex æquo figurent dans le tableau.');
  }
}

export function showRanking(parent, { result: { ranking }, player_rank: rank, phase, category }) {
  const card = add(parent, 'section', 'mp-card mp-standings');
  const final = phase === 'finished';
  if (!final) add(card, 'h2', '', 'Classement général');
  if (!ranking.length) {
    add(card, 'p', '', 'Aucun joueur classé.');
    return;
  }
  const summary = add(card, 'div', 'mp-standing-summary');
  const count = ranking.length + (ranking.length > 1 ? ' joueurs' : ' joueur');
  add(summary, 'span', '', [category, count].filter(Boolean).join(' · '));
  if (rank) add(summary, 'span', 'mp-position', 'Votre position · ' + rank);
  showPodium(card, ranking);

  const table = add(card, 'table', 'mp-ranking');
  table.setAttribute('aria-label', 'Classement complet');
  const header = table.createTHead().insertRow();
  for (const label of ['Classement', 'Nom du joueur', 'Score']) {
    add(header, 'th', '', label).scope = 'col';
  }
  const body = table.createTBody();
  // Before the optional is_self flag is deployed, only a unique rank is unambiguous.
  const unique = rank && ranking.filter(player => player.rank === rank).length === 1;
  for (const player of ranking) {
    const row = body.insertRow();
    const current = player.is_self || (unique && player.rank === rank);
    if (current) row.setAttribute('aria-current', 'true');
    const medal = player.rank <= 3 ? ' mp-place-' + player.rank : '';
    add(row.insertCell(), 'span', 'mp-rank' + medal, player.rank);
    const name = add(row, 'th');
    name.scope = 'row';
    const identity = add(name, 'div', 'mp-player');
    avatar(identity, player);
    const label = add(identity, 'span', '', player.name);
    if (current) add(label, 'span', 'mp-you', 'Vous');
    score(row.insertCell(), player);
  }
  return card;
}
