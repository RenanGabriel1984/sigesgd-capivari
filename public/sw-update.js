/*
 * Troca de versão do service worker (importado pelo sw.js gerado).
 *
 * Motivo: o app shell (index.html) ficava precacheado e preso no service
 * worker anterior, então o navegador continuava carregando o bundle antigo
 * mesmo depois de o preview receber um build novo. Agora o index.html não é
 * mais precacheado; além disso, quando uma versão nova assume, as janelas
 * abertas são recarregadas uma única vez para pegar o HTML e os bundles
 * servidos pelo deploy atual.
 *
 * A marca em Cache Storage evita recarregar em toda ativação: recarrega apenas
 * na primeira ativação deste mecanismo (quando havia versão anterior presa) e
 * nas atualizações seguintes, quando a marca já existe.
 */
const META_CACHE = "sigesgd-sw-meta";
const RELOAD_MARK = "/sw-update-reloaded";

// Primeira instalação (nenhum service worker ativo antes): grava a marca para
// que a ativação não recarregue uma janela que já abriu no build atual.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        if (self.registration.active) return;
        const cache = await caches.open(META_CACHE);
        await cache.put(RELOAD_MARK, new Response("1"));
      } catch {
        /* sem marca: a ativação decide pelo caminho normal */
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      let shouldReload = false;
      try {
        const cache = await caches.open(META_CACHE);
        // Sem a marca: havia uma versão anterior (anterior a este mecanismo)
        // rodando nos clientes — recarrega uma vez para sair do build antigo.
        shouldReload = !(await cache.match(RELOAD_MARK));
        if (shouldReload) await cache.put(RELOAD_MARK, new Response("1"));
      } catch {
        shouldReload = false;
      }

      try {
        await self.clients.claim();
      } catch {
        /* segue para o reload mesmo sem claim */
      }

      if (!shouldReload) return;

      let windows = [];
      try {
        windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      } catch {
        return;
      }

      await Promise.all(
        windows.map(async (client) => {
          if (typeof client.navigate !== "function") return;
          try {
            await client.navigate(client.url);
          } catch {
            /* janela fechada durante a atualização */
          }
        }),
      );
    })(),
  );
});
