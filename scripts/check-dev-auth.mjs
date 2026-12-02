const {
  CON2_APPROVED_DEV_REF: approvedRef,
  CON2_DEV_URL: configuredUrl,
  CON2_DEV_PUBLIC_KEY: publicKey,
} = process.env;

if (!/^[a-z0-9]{20}$/.test(approvedRef ?? '') ||
    configuredUrl !== `https://${approvedRef}.supabase.co` ||
    !publicKey?.startsWith('sb_publishable_')) {
  console.error('Fournir la référence DEV confirmée, son URL exacte et une clé publiable DEV.');
  process.exit(1);
}

try {
  const response = await fetch(new URL('/auth/v1/settings', configuredUrl), {
    headers: { apikey: publicKey },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const result = { projectRef: approvedRef, authSettingsStatus: response.status };

  if (response.ok) {
    const { external } = await response.json();
    result.providers = {
      google: external?.google === true,
      facebook: external?.facebook === true,
    };
  } else {
    process.exitCode = 1;
  }

  console.log(JSON.stringify(result, null, 2));
} catch {
  console.error('Échec du contrôle Auth DEV depuis ce runner. Vérifier DNS, TLS et disponibilité.');
  process.exitCode = 1;
}
