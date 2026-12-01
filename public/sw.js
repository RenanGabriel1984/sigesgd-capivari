/*
 * Placeholder inerte — SIGESGD (preview).
 *
 * O hosting mantém arquivos de deployments antigos acessíveis pelo mesmo
 * caminho. O /sw.js anterior era um script que desregistrava o service worker,
 * apagava todos os caches e recarregava as janelas à força; esse padrão é
 * justamente o que scanners de segurança classificam como hijack de navegador.
 *
 * Este deployment publica /sw.js inerte: um service worker sem handler de
 * fetch, sem cache e sem navegação forçada. Se algum cliente ainda tiver uma
 * versão antiga registrada, ela é substituída por este arquivo e passa a
 * buscar tudo na rede. O index.html do preview não registra nenhum service
 * worker (o PWA fica desabilitado em builds de desenvolvimento/preview).
 */
