import { Task } from '../model/task';

const montrealDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Montreal',
  calendar: 'iso8601',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function montrealDate(now = new Date()): string {
  const parts = montrealDateFormat.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return [year, month, day].join('-');
}

export function isTaskActiveOn(task: Task, today: string): boolean {
  const { activityMode, pauseStart, resumeOn } = task;
  if (activityMode === 'DISABLED') return false;
  if (!pauseStart || !resumeOn) return task.active ?? true;

  if (activityMode === 'PERIOD') {
    return today < pauseStart || today >= resumeOn;
  }

  if (activityMode === 'ANNUAL') {
    const day = today.slice(5);
    const start = pauseStart.slice(5);
    const end = resumeOn.slice(5);
    const paused = start < end ? day >= start && day < end : day >= start || day < end;
    return !paused;
  }

  return task.active ?? true;
}

export function latestTaskResume(task: Task, today: string): string | null {
  const { activityMode, resumeOn } = task;
  if (!resumeOn) return null;
  if (activityMode === 'PERIOD') return resumeOn <= today ? resumeOn : null;
  if (activityMode !== 'ANNUAL') return null;

  const year = Number(today.slice(0, 4));
  const monthDay = resumeOn.slice(5);
  const lastYear = today.slice(5) < monthDay ? year - 1 : year;
  return [String(lastYear).padStart(4, '0'), monthDay].join('-');
}
