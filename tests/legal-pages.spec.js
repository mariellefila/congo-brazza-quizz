import { test, expect } from '@playwright/test';
const paths = ["/pages/regles-du-jeu.html","/pages/politique-confidentialite.html","/pages/conditions-utilisation.html","/pages/suppression-donnees.html","/pages/mentions-legales.html"];
for (const viewport of [{ width:1280,height:800 }, { width:390,height:844 }]) {
  test.describe(`Pages légales ${viewport.width}px`, () => {
    test.use({ viewport });
    test('footer et navigation légale', async ({page}) => {
      await page.goto('/');
      const homeLinks = await page.locator('.site-footer a').evaluateAll(nodes => nodes.map(n=>n.getAttribute('href')));
      for (const path of paths) {
        expect(homeLinks).toContain(path.slice(1));
        const response = await page.goto(path);
        expect(response.status()).toBe(200);
        await expect(page.locator('.hero-nav')).toBeVisible();
        await expect(page.locator('main h1')).toBeVisible();
        await expect(page.locator('.site-footer')).toBeVisible();
        expect(await page.locator('.site-footer a').evaluateAll(nodes => nodes.map(n=>n.getAttribute('href')))).toEqual(homeLinks);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1)).toBe(true);
        await expect(page.getByRole('link',{name:'Congo Brazza Quiz, accueil'})).toHaveAttribute('href','index.html');
        await expect(page.locator('.hero-nav img').first()).toBeVisible();
      }
      await page.goto('/pages/suppression-donnees.html');
      await expect(page.getByRole('link',{name:'Envoyer une demande de suppression'})).toHaveAttribute('href',/^mailto:info-konektag@konektag\.eu\?/);
    });
    test('liens dans la fenêtre de connexion',async ({page})=>{
      await page.goto('/'); await page.getByRole('button',{name:'Se connecter',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'Se connecter'});
      await expect(dialog.getByRole('link',{name:'politique de confidentialité'})).toHaveAttribute('href','pages/politique-confidentialite.html');
      await expect(dialog.getByRole('link',{name:'conditions générales d’utilisation'})).toHaveAttribute('href','pages/conditions-utilisation.html');
      await expect(dialog.getByRole('link',{name:'procédure de suppression des données'})).toHaveAttribute('href','pages/suppression-donnees.html');
    });
  });
}
