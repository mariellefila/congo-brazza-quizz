import { expect, test } from '@playwright/test';

const gameId = '12345678-1234-1234-1234-123456789abc';
const choices = { A: 'Dolisie', B: 'Owando', C: 'Nkayi', D: 'Ouesso' };
const distribution = { A: 2, B: 0, C: 1, D: 3 };

async function openGame(page, role, overrides = {}) {
  const projection = role === 'projection';
  const pad = role === 'pad';
  const state = {
    mode: role === 'network' ? 'network' : 'room',
    phase: pad ? 'question' : 'results',
    round: 1,
    question_count: 2,
    server_now: '2026-12-04T18:00:00Z',
    deadline: pad ? '2026-12-04T18:01:00Z' : null,
    choice_ids: Object.keys(choices),
  };
  if (!pad) {
    state.question = { text: 'Quelle ville ?', choices };
    state.result = { correct_choice: 'A', distribution, unanswered: 1, ranking: [
      { name: 'Joueur A', avatar: '⭐', rank: 1, score: 2, total_time_ms: 5050 },
      { name: 'Joueur B', avatar: '🦁', rank: 1, score: 2, total_time_ms: 5050 },
      { name: 'Joueur C', avatar: '🌴', rank: 3, score: 1, total_time_ms: 3000 },
    ] };
    if (!projection) {
      state.personal_choice = 'B';
      state.player_rank = 1;
    }
  }
  if (role === 'host') {
    Object.assign(state, {
      phase: 'lobby', round: 0, code: 'A1B2C3D4E5', category: 'Géographie',
      host_name: 'Animateur test', share_host_name: false, players: [],
    });
  }
  let snapshot = { ...state, ...overrides };
  await page.route('**/src/lib/supabaseClient.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export async function initSupabase() {
        return {
          auth: {
            getSession: async () => ({ data: { session: ${JSON.stringify(
              projection ? null : { user: { id: 'test-player' } },
            )} } }),
            onAuthStateChange() {},
          },
          rpc: (name) => ({
            abortSignal: () => fetch('/fixture/' + name).then((response) => response.json()),
          }),
        };
      }
    `,
  }));
  await page.route('**/fixture/mp_*', (route) => {
    const expected = projection ? '/fixture/mp_projection' : '/fixture/mp_state';
    if (new URL(route.request().url()).pathname !== expected) return route.abort();
    return route.fulfill({ json: { data: snapshot, error: null } });
  });
  const query = projection ? `projection=${gameId}#token=test` : `game=${gameId}`;
  await page.goto('/pages/multijoueur.html?' + query);
  return () => { snapshot = { ...state, phase: 'results', deadline: null }; };
}

for (const { role, viewport } of [
  { role: 'network', viewport: { width: 375, height: 667 } },
  { role: 'projection', viewport: { width: 1280, height: 720 } },
]) {
  test(`Correction ${role} · pourcentages des votes exprimés et égalité`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openGame(page, role);
    await expect(page.getByRole('heading', { name: /Correction/ })).toHaveText('Correction · Question 1');
    await expect(page.locator('.mp-answer')).toHaveText('✓Dolisie');
    await expect(page.locator('body')).not.toContainText(/Quelle ville|Bonne réponse|Votre réponse|Répartition des réponses|Sans réponse/);
    const bars = page.locator('.mp-votes li');
    await expect(bars.locator('strong')).toHaveText(['A', 'B', 'C', 'D']);
    await expect(bars.locator('.mp-track + span')).toHaveText(['33,3 %', '0 %', '16,7 %', '50 %']);
    await expect(page.locator('.mp-right-choice strong')).toHaveText('A');
    await expect(bars.first().locator('.mp-fill')).toHaveClass(/mp-correct/);
    const ratios = await bars.locator('.mp-fill').evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().height / node.parentElement.getBoundingClientRect().height));
    for (const [index, count] of Object.values(distribution).entries()) {
      expect(ratios[index]).toBeCloseTo(count / 6, 2);
    }
    await expect(page.locator('.mp-podium .mp-place-1')).toHaveCount(2);
    await expect(page.locator('.mp-podium .mp-place-3')).toHaveCount(1);
    await expect(page.locator('.mp-podium')).toContainText('5,05 s');
  });
}

const correctionScreens = [
  [375, 667, 'network'], [390, 844, 'network'], [768, 1024, 'network'],
  [1280, 720, 'projection'], [1920, 1080, 'projection'],
];

for (const [width, height, role] of correctionScreens) {
  for (const count of [1, 2, 3, 10, 20, 50]) {
    test(`Correction compacte · ${width} × ${height} · ${count} joueur(s)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const state = finalState(count, role === 'projection');
      await openGame(page, role, {
        ...state, phase: 'results', category: 'Géographie',
        result: { ranking: state.result.ranking, correct_choice: 'B', unanswered: 0,
          distribution: { A: 0, B: count, C: 0, D: 0 } },
      });
      const rows = page.locator('.mp-ranking tbody tr');
      await expect(rows).toHaveCount(count);
      await expect(page.locator('.mp-votes .mp-track + span')).toHaveText(['0 %', '100 %', '0 %', '0 %']);
      await expect(page.locator('.mp-podium li')).toHaveCount(Math.min(count, 3));
      await expect(page.locator('.mp-ranking [aria-current]')).toHaveCount(role === 'projection' ? 0 : 1);
      if (count > 1) await expect(page.locator('.mp-podium .mp-initials')).toHaveText('N');
      const metrics = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        return {
          correction: box('.mp-standings').top - box('#title').top,
          track: box('.mp-votes .mp-track').height,
          bottom: box('.mp-podium').bottom,
          width: document.documentElement.scrollWidth,
        };
      });
      if (width <= 390) {
        expect(metrics.correction).toBeGreaterThanOrEqual(120);
        expect(metrics.correction).toBeLessThanOrEqual(150);
        expect(metrics.track).toBeLessThanOrEqual(50);
      }
      expect(metrics.bottom).toBeLessThanOrEqual(height);
      expect(metrics.width).toBe(width);
    });
  }

  test(`Correction longue · ${width} × ${height} · aucun vote`, async ({ page }) => {
    const answer = 'La République du Congo, aussi appelée Congo-Brazzaville, ' + 'X'.repeat(90);
    await page.setViewportSize({ width, height });
    await openGame(page, role, {
      question: { text: 'Question non répétée', choices: { ...choices, C: answer } },
      result: { correct_choice: 'C', distribution: { A: 0, B: 0, C: 0, D: 0 },
        unanswered: 3, ranking: finalState(3, false).result.ranking },
    });
    await expect(page.locator('.mp-answer')).toHaveText('✓' + answer);
    await expect(page.locator('.mp-right-choice strong')).toHaveText('C');
    await expect(page.locator('.mp-votes .mp-track + span')).toHaveText(Array(4).fill('0 %'));
    expect(await page.locator('.mp-fill').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height)))
      .toEqual([0, 0, 0, 0]);
    const text = await page.locator('.mp-answer').boundingBox();
    const chart = await page.locator('.mp-votes').boundingBox();
    expect(text.y + text.height).toBeLessThanOrEqual(chart.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('Bilan final · les pourcentages par question conservent les absences', async ({ page }) => {
  const state = finalState(10, false);
  state.result.question_stats = [{ round: 1, correct_choice: 'A', distribution, unanswered: 4 }];
  await openGame(page, 'network', state);
  await expect(page.locator('.mp-chart-percent .mp-track + span')).toHaveText('20%');
  await expect(page.locator('.mp-votes, .mp-answer')).toHaveCount(0);
});

test('Pad Salle : lettres seules pendant la question et aucune correction sur le téléphone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  const finishRound = await openGame(page, 'pad');
  await expect(page.locator('[data-answer]')).toHaveText(Object.keys(choices));

  finishRound();
  await expect(page.getByRole('heading', { name: 'Manche terminée' })).toBeVisible();
  await expect(page.locator('#content')).toHaveText('Attendez la suite sur l’écran de projection.');
});

test('Le salon publie les seuls champs publics vers l’origine configurée après consentement', async ({ page }, testInfo) => {
  const origin = 'https://share-fixture.example';
  const token = '12345678-1234-4234-8234-123456789abc';
  await page.route('**/supabase-config.js', (route) => route.fulfill({
    contentType: 'text/javascript', body: `window.CBQ_SHARE_ORIGIN = '${origin}';`,
  }));
  const payloads = [];
  await page.route(origin + '/i', (route) => {
    payloads.push(route.request().postDataJSON());
    if (payloads.length === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ status: 201, json: {
      token, expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    } });
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openGame(page, 'host');
  const field = page.getByRole('textbox', { name: 'Lien à envoyer' });
  const publish = page.getByRole('button', { name: 'Publier le lien avec aperçu' });
  const consentName = page.getByRole('checkbox', { name: /Inclure mon nom public/ });
  await expect(field).toHaveValue(/code=A1B2C3D4E5$/);
  await expect(consentName).not.toBeChecked();
  const copy = page.getByRole('button', { name: 'Copier le lien à envoyer' });
  await page.getByRole('button', { name: 'Copier le code' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('A1B2C3D4E5');
  await copy.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await field.inputValue());
  expect(payloads).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('salon-avant-consentement.png'), fullPage: true });

  await publish.click();
  await expect(page.getByText('Aperçu indisponible. Le lien direct reste disponible.')).toBeVisible();
  await expect(field).toHaveValue(/code=A1B2C3D4E5$/);
  await consentName.check();
  await publish.click();
  const link = origin + '/i/' + token;
  await expect(field).toHaveValue(link);
  await copy.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('Permission denied'); };
  });
  await copy.click();
  await expect(page.getByText('Lien sélectionné. Copiez-le depuis le champ.')).toBeVisible();
  expect(await field.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe(link);
  const fields = { code: 'A1B2C3D4E5', category: 'Géographie', mode: 'room', consent: true };
  expect(payloads).toEqual([{ ...fields, host_name: null }, { ...fields, host_name: 'Animateur test' }]);
  for (const name of ['Email', 'WhatsApp', 'Facebook']) {
    const href = await page.getByRole('link', { name, exact: true }).getAttribute('href');
    expect(decodeURIComponent(href)).toContain(link);
  }
  await page.screenshot({ path: testInfo.outputPath('salon-apercu-publie.png'), fullPage: true });
});

function finalState(count, projection) {
  const ranking = Array.from({ length: count }, (_, index) => ({
    name: index === 1 ? 'N'.repeat(40) : 'Joueur ' + (index + 1),
    avatar: ['🦁', null, '🎵', '⭐'][index % 4],
    rank: index + 1,
    score: Math.max(10 - index, 0),
    total_time_ms: 10000 + index * 1000,
  }));
  return {
    phase: 'finished', category: 'Histoire', question_count: 10, round: 10,
    player_rank: projection ? undefined : count, result: { ranking, question_stats: [] },
  };
}

for (const [device, width, height, role] of [
  ['mobile', 320, 640, 'network'], ['tablette', 768, 1024, 'network'],
  ['ordinateur', 1440, 900, 'network'], ['projection', 1280, 720, 'projection'],
]) {
  for (const count of [1, 2, 3, 10, 20, 50]) {
    test(`Classement final · ${device} · ${count} joueur(s)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const projection = role === 'projection';
      const state = finalState(count, projection);
      await openGame(page, role, state);
      const rows = page.locator('.mp-ranking tbody tr');
      await expect(rows).toHaveCount(count);
      await expect(page.getByRole('columnheader')).toHaveText(['Classement', 'Nom du joueur', 'Score']);
      await expect(rows.locator('td:first-child')).toHaveText(state.result.ranking.map(p => String(p.rank)));
      await expect(rows.locator('.mp-points')).toHaveText(state.result.ranking.map(p => p.score + (p.score > 1 ? ' pts' : ' pt')));
      await expect(rows.locator('.mp-you')).toHaveCount(projection ? 0 : 1);
      if (!projection) await expect(rows.last()).toHaveAttribute('aria-current', 'true');
      const leaders = page.locator('.mp-podium li');
      await expect(leaders).toHaveCount(Math.min(3, count));
      await expect(leaders.first()).toHaveCSS('animation-name', 'none');
      await expect(leaders.first().locator('.mp-face')).toHaveText('🦁');
      if (count >= 2) {
        await expect(rows.nth(1)).toContainText('N'.repeat(40));
        await expect(leaders.nth(1).locator('.mp-initials')).toHaveText('N');
      }
      const [gold, silver, bronze] = await leaders.locator('.mp-step').evaluateAll(nodes =>
        nodes.map(node => node.getBoundingClientRect().toJSON()));
      if (silver) {
        expect(silver.x).toBeLessThan(gold.x);
        expect(silver.height).toBeLessThan(gold.height);
      }
      if (bronze) {
        expect(bronze.x).toBeGreaterThan(gold.x);
        expect(bronze.height).toBeLessThan(silver.height);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(await page.locator('.mp-ranking, .mp-podium, .mp-ranking th, .mp-ranking td').evaluateAll(
        nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1),
      )).toBe(true);
    });
  }
}

test('Ex æquo homonymes : une seule ligne personnelle, sans départage visuel', async ({ page }) => {
  const state = finalState(4, false);
  state.player_rank = 1;
  state.result.ranking = [0, 1, 2, 3].map(i => ({
    name: 'Lou Kodia', rank: 1, score: 8, total_time_ms: null, avatar: null, is_self: i === 1,
  }));
  await openGame(page, 'network', state);
  const rows = page.locator('.mp-ranking tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(page.locator('.mp-podium .mp-place-1')).toHaveCount(3);
  await expect(page.locator('.mp-podium .mp-face')).toHaveText(['LK', 'LK', 'LK']);
  await expect(page.locator('.mp-duration')).toHaveCount(0);
  await expect(page.locator('.mp-you')).toHaveCount(1);
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.mp-tie-note')).toBeVisible();
});
