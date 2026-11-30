// 아주 단순한 한국 번호 우선 E.164 정규화. 이미 +로 시작하면 그대로 둔다.
// 연락처에는 "010-1234-5678", "+82 10-1234-5678", "+82 (0)10-1234-5678", "0082-10-1234-5678" 처럼 여러 모양으로 저장돼 있어서
// 모두 같은 번호(+821012345678)로 맞춘다. 모양이 달라 서로 못 찾는 일이 없게 하기 위해서다.
export function toE164(raw: string): string | null {
  let digits = raw.replace(/[^\d+]/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`; // 국제전화 접속번호(0082…)
  if (digits.startsWith('+820')) return `+82${digits.slice(4)}`; // +82 (0)10… 처럼 0이 남아 있는 경우
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('0')) return `+82${digits.slice(1)}`;
  if (digits.startsWith('82')) return `+${digits}`;
  return `+82${digits}`;
}
