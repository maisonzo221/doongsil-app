const DEFAULT_POOL_LENGTH_METERS = 25;

/** 100m 기준 평균 페이스(초)를 계산한다. 거리/시간이 없으면 undefined. */
export function computePaceSecPer100m(
  distanceMeters?: number,
  durationMinutes?: number
): number | undefined {
  if (!distanceMeters || !durationMinutes) return undefined;
  const totalSeconds = durationMinutes * 60;
  return Math.round((totalSeconds / distanceMeters) * 100);
}

export function formatPace(secPer100m?: number): string {
  if (!secPer100m) return '-';
  const min = Math.floor(secPer100m / 60);
  const sec = secPer100m % 60;
  return `${min}'${String(sec).padStart(2, '0')}"/100m`;
}

/**
 * 랩(구간) 단위 데이터가 없을 때 전체 평균으로 근사한 SWOLF.
 * SWOLF = 한 구간 소요 시간(초) + 그 구간의 스트로크 수.
 * poolLengthMeters는 실제 수영장 레인 길이를 모를 때의 기본값(25m)을 쓴다.
 */
export function estimateSwolf(
  distanceMeters?: number,
  durationMinutes?: number,
  strokeCount?: number,
  poolLengthMeters: number = DEFAULT_POOL_LENGTH_METERS
): number | undefined {
  if (!distanceMeters || !durationMinutes || !strokeCount) return undefined;
  const lengths = distanceMeters / poolLengthMeters;
  if (lengths <= 0) return undefined;
  const secPerLength = (durationMinutes * 60) / lengths;
  const strokesPerLength = strokeCount / lengths;
  return Math.round(secPerLength + strokesPerLength);
}

export interface LapSample {
  /** 그 구간(한 레인)을 헤엄친 시간(초). 쉬는 시간은 들어 있지 않다. */
  seconds: number;
  /** 그 구간의 스트로크 수. */
  strokes: number;
}

/**
 * 레인(구간)별 기록으로 계산한 SWOLF — 애플워치가 레인마다 남기는 (시작·끝 시각, 스트로크 수)를 쓴다.
 * 레인 사이에 쉰 시간은 구간에 들어 있지 않아서, 전체 운동 시간으로 근사하는 estimateSwolf처럼 부풀지 않는다.
 * 2레인 미만이거나 값이 비현실적이면(시간 5초 미만·4분 초과, 스트로크 0) 그 레인은 버리고, 남는 게 2개 미만이면 undefined.
 */
export function swolfFromLaps(laps: LapSample[]): number | undefined {
  const valid = laps.filter((l) => l.strokes > 0 && l.seconds >= 5 && l.seconds <= 240);
  if (valid.length < 2) return undefined;
  const avgSec = valid.reduce((s, l) => s + l.seconds, 0) / valid.length;
  const avgStrokes = valid.reduce((s, l) => s + l.strokes, 0) / valid.length;
  return Math.round(avgSec + avgStrokes);
}
