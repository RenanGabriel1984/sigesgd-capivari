/*
 * SERVICE WORKER AUTODESTRUTIVO (preview).
 *
 * O PWA do preview ficou preso no navegador: um service worker antigo servia o
 * index.html precacheado e, com ele, o bundle de um deploy anterior — mesmo
 * depois de o servidor publicar um build novo.
 *
 * Este arquivo é publicado em /sw.js no preview. Ao ser buscado pelo navegador
 * que ainda tem a versão antiga, ele assume, desregistra o service worker,
 * apaga TODOS os caches (inclusive o precache do app shell antigo) e recarrega
 * as janelas abertas: a próxima navegação vai direto à rede e recebe o HTML e
 * os bundles do deploy atual. Não exige nenhuma ação manual do usuário.
 *
 * O preview é compilado com o PWA desabilitado (vite.config.ts), então nada
 * volta a registrar um service worker nessa origem.
 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.registration.unregister();
      } catch {
        /* segue: os caches e o reload são o que importa */
      }

      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      } catch {
        /* cache bloqueado: o reload da rede ainda resolve o bundle */
      }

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
            /* janela fechada durante a limpeza */
          }
        }),
      );
    })(),
  );
});
