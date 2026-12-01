export function AppVersion() {
  const buildLabel = __APP_BUILD__ === "local" ? "" : ` · build ${__APP_BUILD__}`;

  return (
    <p
      className="text-[10px] leading-relaxed text-muted-foreground/70"
      aria-label={`Versão ${__APP_VERSION__}${buildLabel}`}
      title="Identificação da versão e do build publicado"
    >
      Versão {__APP_VERSION__}{buildLabel}
    </p>
  );
}
