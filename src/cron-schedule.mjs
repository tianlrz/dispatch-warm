/** The five-field cron expressions Claude Code schedules wake-ups with, read in local time. */

const FIELD_RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]

/** The values one field allows, or null when it is not `*`, a number, a range or a step. */
function fieldValues(field, [min, max]) {
  const values = new Set()
  for (const part of field.split(',')) {
    const match = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!match) return null
    const [, first, last, step] = match
    const from = first === undefined ? min : Number(first)
    const to = first === undefined ? max : Number(last ?? first)
    const every = Number(step ?? 1)
    // A step after a single number is not part of the documented syntax.
    if (step !== undefined && first !== undefined && last === undefined) return null
    if (from < min || to > max || from > to || every < 1) return null
    for (let value = from; value <= to; value += every) values.add(value)
  }
  return values
}

/** A test for whether the expression fires in the minute of a Date, or null if it cannot be read. */
export function cronMatcher(expression) {
  const fields = typeof expression === 'string' ? expression.trim().split(/\s+/) : []
  if (fields.length !== 5) return null
  const values = fields.map((field, i) => fieldValues(field, FIELD_RANGES[i]))
  if (values.includes(null)) return null
  const [minutes, hours, days, months, weekdays] = values
  if (weekdays.has(7)) weekdays.add(0)
  // As in cron, when both day fields are restricted a date matching either one fires.
  const eitherDay = !fields[2].startsWith('*') && !fields[4].startsWith('*')
  return (date) => {
    const day = days.has(date.getDate())
    const weekday = weekdays.has(date.getDay())
    return (
      minutes.has(date.getMinutes()) &&
      hours.has(date.getHours()) &&
      months.has(date.getMonth() + 1) &&
      (eitherDay ? day || weekday : day && weekday)
    )
  }
}
