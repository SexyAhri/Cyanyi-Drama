export function estimateSpeechDurationSeconds(value: string) {
  const cjk = Array.from(value).filter((character) =>
    /[\u3400-\u9fff\uf900-\ufaff]/u.test(character),
  ).length;
  const words = value
    .replace(/[\u3400-\u9fff\uf900-\ufaff]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const punctuationPauses = (value.match(/[，,。.!！？?；;：:…]/g) ?? [])
    .length;
  return Math.max(
    1,
    Math.ceil(cjk / 4.2 + words / 2.6 + punctuationPauses * 0.18),
  );
}
