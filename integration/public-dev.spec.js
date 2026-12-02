import { expect, test } from '@playwright/test';

const projectRef = process.env.CBQ_DEV_PROJECT_REF ?? '';
const localOrigin = 'http://127.0.0.1:4174';
const devOrigin = `https://${projectRef}.supabase.co`;
const readOnlyOrigins = new Set([localOrigin, 'https://cdn.jsdelivr.net']);

test.beforeEach(async ({ context, page, request }) => {
  expect(projectRef, 'Définir CBQ_DEV_PROJECT_REF avec la référence DEV confirmée par CON-2').toMatch(/^[a-z]{20}$/);

  const config = await request.get('/supabase-config.js', { maxRedirects: 0 });
  expect(config.status()).toBe(200);
  const servedURL = (await config.text()).match(/^window\.SUPABASE_URL\s*=\s*["']([^"']+)["']/m)?.[1];
  expect(servedURL === devOrigin, 'La configuration servie doit cibler le projet DEV confirmé').toBe(true);

  await context.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    const method = route.request().method();
    if (readOnlyOrigins.has(origin) && ['GET', 'HEAD'].includes(method)) return route.continue();
    if (origin === devOrigin && pathname === '/auth/v1/settings' && ['GET', 'OPTIONS'].includes(method)) {
      return route.continue();
    }
    return route.abort();
  });

  await page.goto('/index.html', { waitUntil: 'domcontentloaded' });
});

test('la configuration du frontend donne accès aux réglages Auth de Supabase DEV', async ({ page }) => {
  await expect.poll(() => page.evaluate(async () => {
    const { isSupabaseInitialized } = await import('/src/lib/supabaseClient.js');
    return isSupabaseInitialized();
  }), { message: 'Le frontend doit initialiser son client Supabase réel' }).toBe(true);

  const result = await page.evaluate(async () => {
    const response = await fetch(new URL('/auth/v1/settings', window.SUPABASE_URL), {
      headers: { apikey: window.SUPABASE_ANON_KEY },
      redirect: 'error',
    });
    if (!response.ok) return { status: response.status };

    const { external } = await response.json();
    return { status: response.status, hasProviderSettings: typeof external === 'object' && external !== null };
  });
  expect(result).toEqual({ status: 200, hasProviderSettings: true });
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 375, height: 667 }]) {
  test.describe(`Quiz invité ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test('termine une partie depuis l’accueil et revient aux catégories', async ({ page }) => {
      await page.getByRole('link', { name: 'Jouer', exact: true }).click();
      await page.getByRole('link', { name: 'Continuer sans se connecter' }).click();
      const soloHeading = page.getByRole('heading', { name: /^jouer seul$/i });
      if (viewport.width <= 749) {
        await soloHeading.click();
      } else {
        await page.locator('[data-mode-slug="solo"]').click();
      }
      await page.locator('[data-category-slug="geographie"]').click();

      const options = page.locator('.solo-quiz-answers .quiz-option-btn');
      const next = page.locator('[data-solo-quiz-next]');
      for (let question = 1; question <= 10; question += 1) {
        await expect(page.getByText(`Questions ${question}/10`, { exact: true })).toBeVisible();
        await expect(options).toHaveCount(4);
        await expect(next).toBeDisabled();
        if (viewport.width < 400 && question === 1) {
          await expect(options.last()).toBeInViewport({ ratio: 1 });
          await expect(next).toBeInViewport({ ratio: 1 });
        }
        await options.first().click();
        await expect(next).toBeEnabled();
        await next.click();
      }

      await expect(page.locator('.solo-result-title')).toBeVisible();
      await expect(page.locator('.solo-result-score strong')).toHaveText(/^\d+$/);
      await expect(page.getByRole('link', { name: /Voir le classement/i })).toHaveAttribute('href', 'pages/leaderboard.html');
      await page.getByRole('button', { name: 'Changer de catégorie' }).click();
      await expect(page.locator('#category-modal-title')).toBeVisible();
    });
  });
}

test('la proposition de question demande une connexion et permet de revenir à l’accueil', async ({ page }) => {
  await page.locator('footer').getByRole('link', { name: 'Proposer une question', exact: true }).click();
  await expect(page).toHaveURL('/pages/proposer-question.html');
  await expect(page.locator('[data-question-submission-auth-state]')).toBeVisible();
  await expect(page.locator('[data-question-submission-form]')).toBeHidden();
  await page.getByRole('link', { name: 'Retour à l’accueil' }).click();
  await expect(page).toHaveURL('/index.html');
  await expect(page.locator('#heroVideo')).toBeVisible();
});

test('la page de proposition publicitaire s’ouvre et revient à l’accueil', async ({ page }) => {
  await page.locator('footer').getByRole('link', { name: 'Proposer une pub', exact: true }).click();
  await expect(page).toHaveURL('/pages/proposer-publicite.html');
  await expect(page.getByRole('heading', { name: /Pour votre publicité/ })).toBeVisible();
  await page.getByRole('link', { name: /Retour/ }).click();
  await expect(page).toHaveURL('/index.html');
});
