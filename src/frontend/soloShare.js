import { getShareOrigin } from './shareOrigin.js';
import { recordSoloGame } from '../api/playerProfile.js';
import { getSupabase, isSupabaseInitialized } from '../lib/supabaseClient.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function persistSoloGame(result, categorySlug, categoryName) {
  const answers = result.answers || [];
  if (!answers.length || !isSupabaseInitialized()) return null;

  try {
    const supabase = getSupabase();
    const { data } = await supabase.auth.getSession();
    if (!data?.session) return null;
    const game = await recordSoloGame(supabase, {
      categorySlug, categoryName, score: result.score,
      results: answers.map((answer) => answer.isCorrect),
      answers,
    });
    return game?.game_id ? { supabase, gameId: game.game_id } : null;
  } catch {
    return null;
  }
}

export function bindSoloShare(container, result, category) {
  const controls = container.querySelector('.solo-result-share');
  controls.insertAdjacentHTML('afterend', `
    <form class="solo-share-form" hidden>
      <label>Prénom ou pseudonyme public
        <input name="firstName" required maxlength="40" autocomplete="off" />
      </label>
      <label><input type="checkbox" required /> J’accepte de rendre publics le prénom
        saisi, mon score, la catégorie et le temps moyen via le lien.</label>
      <button type="submit">Créer mon lien</button>
      <button type="button" data-share-cancel>Annuler</button>
    </form>
    <p class="solo-share-status" role="status"></p>
    <div class="solo-share-ready" hidden>
      <a data-share-platform target="_blank" rel="noopener noreferrer" hidden></a>
      <button type="button" data-share-file hidden>Partager le lien</button>
      <label>Lien du résultat <input data-share-link type="url" readonly /></label>
      <button type="button" data-share-copy>Copier le lien</button>
      <img data-share-preview alt="Carte personnalisée du résultat" hidden />
      <a data-share-download download="score-cbq.png" hidden>Télécharger la carte</a>
      <a data-share-public-image target="_blank" rel="noopener noreferrer">Ouvrir l’image publique</a>
    </div>`);

  const form = container.querySelector('.solo-share-form');
  const nameInput = form.elements.firstName;
  const submit = form.querySelector('[type=submit]');
  const cancel = form.querySelector('[data-share-cancel]');
  const status = container.querySelector('.solo-share-status');
  const ready = container.querySelector('.solo-share-ready');
  const platform = ready.querySelector('[data-share-platform]');
  const native = ready.querySelector('[data-share-file]');
  const link = ready.querySelector('[data-share-link]');
  const preview = ready.querySelector('[data-share-preview]');
  const download = ready.querySelector('[data-share-download]');
  const publicImage = ready.querySelector('[data-share-public-image]');
  let channel;
  let shareUrl;
  let file;

  function showActions() {
    platform.hidden = channel === 'native';
    native.hidden = channel !== 'native' || !navigator.share;
    if (channel === 'facebook') {
      platform.href = 'https://www.facebook.com/sharer/sharer.php?' + new URLSearchParams({ u: shareUrl });
      platform.textContent = 'Ouvrir Facebook';
    }
    if (channel === 'whatsapp') {
      platform.href = 'https://wa.me/?' + new URLSearchParams({ text: shareUrl });
      platform.textContent = 'Ouvrir WhatsApp';
    }
    status.textContent = channel === 'native' && !navigator.share
      ? 'Le partage natif est indisponible. Copiez le lien ou téléchargez la carte.'
      : 'Votre lien de résultat est prêt.';
    ready.hidden = false;
  }

  for (const target of ['facebook', 'whatsapp', 'native']) {
    controls.querySelector(`[data-share-${target}]`).addEventListener('click', () => {
      if (submit.disabled && !shareUrl) return;
      channel = target;
      if (shareUrl) {
        showActions();
        return;
      }
      if (!getShareOrigin()) {
        status.textContent = 'Le service de partage est indisponible.';
        return;
      }
      form.hidden = false;
      nameInput.focus();
    });
  }

  cancel.addEventListener('click', () => {
    form.reset();
    form.hidden = true;
    controls.querySelector(`[data-share-${channel}]`).focus();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    const firstName = nameInput.value.trim();
    if (!/^\p{L}+(?:['’-]\p{L}+)*$/u.test(firstName)) {
      status.textContent = 'Saisissez un seul prénom ou pseudonyme, avec des lettres, un trait d’union ou une apostrophe.';
      nameInput.focus();
      return;
    }

    submit.disabled = true;
    cancel.disabled = true;
    status.textContent = 'Création du lien…';
    try {
      const origin = getShareOrigin();
      const response = await fetch(`${origin}/r`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: firstName,
          category,
          correct: result.correctAnswers ?? result.score,
          total: result.total,
          average_seconds: result.averageTimeSeconds,
          consent: true,
        }),
      });
      if (!response.ok) throw new Error('Partage indisponible');
      const { token } = await response.json();
      if (typeof token !== 'string' || !uuid.test(token)) throw new Error('Partage indisponible');
      if (!controls.isConnected) return;
      shareUrl = `${getShareOrigin()}/r/${token}`;
      link.value = shareUrl;
      const imageFile = matchMedia('(min-width: 768px)').matches ? 'score.png' : 'score-portrait.png';
      publicImage.href = `${shareUrl}/${imageFile}`;
      form.reset();
      form.hidden = true;
      showActions();
      (channel === 'native' ? (native.hidden ? link : native) : platform).focus();

      const image = await fetch(publicImage.href);
      if (!image.ok || image.headers.get('Content-Type') !== 'image/png') throw new Error('Image de partage indisponible');
      const png = await image.blob();
      if (!controls.isConnected) return;
      file = new File([png], 'score-cbq.png', { type: 'image/png' });
      if (navigator.canShare?.({ url: shareUrl, files: [file] })) {
        native.textContent = 'Partager la carte et le lien';
      }
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        preview.src = download.href = reader.result;
        preview.hidden = download.hidden = false;
      });
      reader.readAsDataURL(file);
    } catch {
      status.textContent = shareUrl
        ? 'La carte personnalisée est indisponible. Le lien du résultat est prêt.'
        : 'Impossible de créer le lien. Vérifiez votre connexion ou réessayez.';
    } finally {
      submit.disabled = false;
      cancel.disabled = false;
    }
  });

  native.addEventListener('click', async () => {
    const payload = { title: 'Congo Brazza Quiz', url: shareUrl };
    try {
      if (file && navigator.canShare?.({ ...payload, files: [file] })) {
        await navigator.share({ ...payload, files: [file] });
      } else {
        await navigator.share(payload);
        status.textContent = 'Lien partagé. Vous pouvez aussi télécharger la carte.';
      }
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = 'Vous pouvez copier le lien ou télécharger la carte.';
    }
  });

  ready.querySelector('[data-share-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      status.textContent = 'Lien copié.';
    } catch {
      link.focus();
      link.select();
      status.textContent = 'Copiez le lien sélectionné.';
    }
  });
}
