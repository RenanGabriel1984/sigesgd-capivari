/**
 * Conversão de um campo date HTML para timestamp local estável.
 *
 * A data é ancorada ao meio-dia local para que a apresentação da data não
 * recue um dia por diferenças de fuso horário. A hora não representa a hora
 * física do recebimento; o SIGESGD registra somente o dia informado.
 */
export function localDateInputToTimestamp(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const [yearPart, monthPart, dayPart] = value.split("-");
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);

  // Date normaliza datas impossíveis (por exemplo, 31/02); não as aceite.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  const timestamp = date.getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function isValidLocalDateInput(value: string): boolean {
  return localDateInputToTimestamp(value) !== null;
}


export function todayLocalDateInput(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isFutureLocalDateInput(value: string, today: string = todayLocalDateInput()): boolean {
  return isValidLocalDateInput(value) && value > today;
}
