export async function mockLandingSupabase(page, {
  session = null,
  isAdmin = false,
  oauthSession = null,
} = {}) {
  await page.route('**/supabase-config.js', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: "window.SUPABASE_URL = 'https://example.supabase.co'; window.SUPABASE_ANON_KEY = 'test-anon-key';",
  }));

  await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export function createClient() {
        const sessionKey = 'test.oauthSession';
        const userSession = JSON.parse(sessionStorage.getItem(sessionKey)) ?? ${JSON.stringify(session)};

        return {
          auth: {
            async getSession() {
              return { data: { session: userSession }, error: null };
            },
            async signInWithOAuth({ provider, options }) {
              const nextSession = ${JSON.stringify(oauthSession)};
              if (provider !== 'google' || !nextSession) {
                return { error: new Error('Unexpected OAuth request') };
              }
              sessionStorage.setItem(sessionKey, JSON.stringify(nextSession));
              window.location.assign(options.redirectTo);
              return { error: null };
            },
          },
          from(table) {
            if (table === 'players') {
              return { upsert: () => ({ select: () => ({ maybeSingle: () => ({ data: null, error: null }) }) }) };
            }
            if (table !== 'admin_users') throw new Error('Unexpected table: ' + table);

            return {
              select() {
                return {
                  eq(userField, userId) {
                    return {
                      eq(activeField, active) {
                        return {
                          maybeSingle() {
                            const matches = userField === 'user_id'
                              && userId === userSession?.user.id
                              && activeField === 'active'
                              && active === true;
                            const data = matches && ${isAdmin}
                              ? { user_id: userId, role: 'admin', active: true }
                              : null;
                            return { data, error: null };
                          },
                        };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
    `,
  }));
}
