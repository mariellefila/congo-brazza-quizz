import { test, expect } from '@playwright/test';

for (const viewport of [
  { width: 390, height: 844 },
  { width: 375, height: 667 },
]) {
  test(`le gamepad mobile affiche les quatre réponses sans défilement (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');

    await page.evaluate(() => {
      document.body.classList.add('solo-quiz-active');
      const overlay = document.querySelector('[data-category-overlay]');
      const modal = document.querySelector('[data-category-modal]');
      const stage = document.querySelector('[data-quiz-stage]');
      overlay.hidden = false;
      modal.hidden = false;
      modal.classList.add('is-quiz-active');
      stage.hidden = false;
      document.querySelector('[data-solo-quiz-next]').hidden = false;
      document.querySelector('#soloQuiz').innerHTML = `
        <div class="solo-quiz-category">Histoire</div>
        <div class="solo-quiz-content">
          <h3 class="solo-quiz-question">En quelle année le Congo-Brazzaville a-t-il obtenu son indépendance ?</h3>
          <p id="soloTimer">00:30 seconde</p>
          <div class="solo-quiz-answers">
            ${['A', 'B', 'C', 'D'].map((letter) => `<button class="quiz-option-btn"><span class="quiz-option-index">${letter}</span><span class="quiz-option-text">Réponse ${letter}</span></button>`).join('')}
          </div>
        </div>`;
    });

    const fourthAnswer = page.locator('.solo-quiz-answers .quiz-option-btn').nth(3);
    const nextButton = page.getByRole('button', { name: /Prochaine question/i });
    await expect(fourthAnswer).toBeVisible();
    await expect(nextButton).toBeVisible();
    const answerWidths = await page.locator('.solo-quiz-answers .quiz-option-btn').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().width));
    expect(answerWidths.every((width) => width === answerWidths[0])).toBe(true);
    const fourthAnswerBox = await fourthAnswer.boundingBox();
    const nextButtonBox = await nextButton.boundingBox();
    expect(fourthAnswerBox?.y + fourthAnswerBox?.height).toBeLessThanOrEqual(viewport.height);
    expect(nextButtonBox?.y).toBeGreaterThanOrEqual(fourthAnswerBox?.y + fourthAnswerBox?.height);
    expect(nextButtonBox?.y + nextButtonBox?.height).toBeLessThanOrEqual(viewport.height);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(viewport.height);
  });
}

test.describe('Congo-Brazza Quizz', () => {
  // This suite validates the guest catalogue and gameplay without depending on
  // the timing or availability of DEV Auth/CDN; real connectivity is exercised
  // by integration/public-dev.spec.js.
  test.beforeEach(async ({ page }) => {
    await page.route('**/supabase-config.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: '// Guest mode: intentionally no Supabase configuration.',
    }));
  });
  test('loads the menu and completes a quiz session', async ({ page }) => {
    await page.goto('/pages/categorie.html');

    await expect(page.getByRole('heading', { name: /Quiz : Congo-Brazzaville/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Géographie' })).toBeVisible();

    await page.getByRole('button', { name: 'Géographie' }).click();
    await expect(page.locator('#timer')).toHaveText(/Temps restant : \d+ secondes/);
    await expect(page.locator('.quiz-option-btn')).toHaveCount(4);

    for (let index = 0; index < 10; index += 1) {
      await page.locator('.quiz-option-btn').first().click();
      if (index < 9) {
        await expect(page.locator('.quiz-option-btn')).toHaveCount(4);
      }
    }

    await expect(page.locator('.solo-result-title')).toBeVisible();
    await expect(page.locator('.solo-result-score strong')).toHaveText(/\d+/);
    await expect(page.locator('.solo-result-stats article').first()).toContainText(/\d+\/10/);
    await expect(page.getByRole('link', { name: /Voir le classement/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rejouer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Changer de catégorie' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fermer la fenêtre des catégories' })).toBeVisible();

    await page.getByRole('button', { name: /Rejouer/i }).click();
    await expect(page.locator('.quiz-category-badge')).toContainText('Géographie');
    await expect(page.locator('.quiz-option-btn')).toHaveCount(4);
  });

  test('le résultat permet de revenir au choix de catégorie', async ({ page }) => {
    await page.goto('/pages/categorie.html');
    await page.getByRole('button', { name: 'Géographie' }).click();

    for (let index = 0; index < 10; index += 1) {
      await page.locator('.quiz-option-btn').first().click();
    }

    await expect(page.locator('.solo-result-title')).toBeVisible();
    await page.getByRole('button', { name: 'Changer de catégorie' }).click();
    await expect(page.locator('#menu h3')).toHaveText('CHOISISSEZ VOTRE CATÉGORIE');
  });

  test('le carrousel publicitaire apparaît au-dessus des boutons de fin', async ({ page }) => {
    await page.goto('/pages/categorie.html');
    await page.getByRole('button', { name: 'Géographie' }).click();

    for (let index = 0; index < 10; index += 1) {
      await page.locator('.quiz-option-btn').first().click();
    }

    const carousel = page.locator('[data-result-ad-carousel]');
    await expect(carousel).toBeVisible();
    await expect(carousel.locator('.ad-carousel__slide')).toHaveCount(3);

    const carouselBox = await carousel.boundingBox();
    const replayBox = await page.getByRole('button', { name: 'Rejouer' }).boundingBox();
    const categoryBox = await page.getByRole('button', { name: 'Changer de catégorie' }).boundingBox();

    expect(carouselBox?.y).toBeLessThan(replayBox?.y ?? Number.MAX_SAFE_INTEGER);
    expect(carouselBox?.y).toBeLessThan(categoryBox?.y ?? Number.MAX_SAFE_INTEGER);
  });

  test('le message de félicitations reste dans la largeur du mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pages/categorie.html');
    await page.getByRole('button', { name: 'Géographie' }).click();

    for (let index = 0; index < 10; index += 1) {
      await page.locator('.quiz-option-btn').first().click();
    }

    const title = page.locator('.solo-result-title');
    await expect(title).toBeVisible();

    const box = await title.boundingBox();
    expect(box?.width).toBeLessThanOrEqual(340);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('smoke: reads all categories and starts a quiz with questions', async ({ page }) => {
    await page.goto('/pages/categorie.html');
    await expect(page.getByRole('heading', { name: /Quiz : Congo-Brazzaville/i })).toBeVisible();
    await expect(page.locator('#menu h2')).toHaveText(/Choisissez une catégorie/i);

    const categoryButtons = page.locator('#menu button');
    await expect(categoryButtons.first()).toBeVisible();
    const totalButtons = await categoryButtons.count();
    expect(totalButtons).toBeGreaterThan(1);

    const categoryNames = [];
    for (let index = 0; index < totalButtons; index += 1) {
      const name = (await categoryButtons.nth(index).textContent())?.trim() || '';
      if (name && !/aléatoire/i.test(name)) {
        categoryNames.push(name);
      }
    }

    expect(categoryNames.length).toBeGreaterThan(0);

    for (const categoryName of categoryNames) {
      await page.getByRole('button', { name: categoryName, exact: true }).click();

      await expect(page.locator('#categoryTitle')).toHaveText(new RegExp(`^Quiz : ${categoryName}$`, 'i'));
      await expect(page.locator('#timer')).toHaveText(/Temps restant : \d+ secondes/);

      const questionTitle = page.locator('#quiz h3').first();
      await expect(questionTitle).toBeVisible();
      await expect(questionTitle).not.toHaveText(/^\s*$/);

      const options = page.locator('.quiz-option-btn');
      await expect(options).toHaveCount(4);

      await page.goto('/pages/categorie.html');
      await expect(page.getByRole('heading', { name: /Quiz : Congo-Brazzaville/i })).toBeVisible();
    }
  });
});

test('le catalogue solo utilise le nom de catégorie et normalise les options importées', async () => {
  const { initWithSupabase, getCategories, getQuestions } = await import('../src/application/quizService.js');
  const options = ['un', 'deux', 'trois', 'quatre'];
  const data = [JSON.stringify(options), options, 'invalide'].map((value, index) => ({
    category_id: 'gographie', categories: { name: 'Géographie' },
    question: String(index), options: value, answer: 'un',
  }));
  await initWithSupabase({
    from: () => ({ select: (columns) => {
      expect(columns).toContain('categories(name)');
      return { order: async () => ({ data }) };
    } }),
  });
  expect(getCategories().map(({ name }) => name)).toEqual(['Géographie']);
  const questions = getQuestions('geographie');
  expect(questions).toHaveLength(2);
  for (const question of questions) expect(question.options).toEqual(options);
});
