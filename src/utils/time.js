const TIME_ZONE = 'Asia/Manila';

function formatEventDate(dateInput) {
  const d = new Date(dateInput);
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(d);
}

function formatTime12h(dateInput) {
  const d = new Date(dateInput);
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(d);
}

function formatDateTimeManila(dateInput) {
  if (!dateInput) return null;
  const d = new Date(dateInput);
  return (
    new Intl.DateTimeFormat('en-PH', {
      timeZone: TIME_ZONE,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }).format(d) + ' PHT'
  );
}

function toSqlDateTimeManila(dateInput = new Date()) {
  const d = new Date(dateInput);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(d);

  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

module.exports = {
  TIME_ZONE,
  formatEventDate,
  formatTime12h,
  formatDateTimeManila,
  toSqlDateTimeManila
};