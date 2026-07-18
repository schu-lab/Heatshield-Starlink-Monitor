import { isNativeAlertType, titleForNativeAlertType } from '../../shared/alertRules'
import type { EventRecord } from '../../shared/types'

export function eventTitle(event: Pick<EventRecord, 'type'>): string {
  return isNativeAlertType(event.type) ? titleForNativeAlertType(event.type) : humanize(event.type)
}

function humanize(value: string): string {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (character) => character.toUpperCase())
}
