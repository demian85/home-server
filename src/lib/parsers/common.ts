import { automaticTemperatureHandler } from '@lib/actions.js'
import {
  getDeviceKey,
  getDevicePower,
  getDeviceStatus,
  getSystemStatus,
  setDeviceKey,
  setDevicePower,
  setDeviceStatus,
  setSystemStatus,
} from '@lib/db.js'
import { sendNotification } from '@lib/telegram/index.js'
import { Parser, PowerStatus, TasmotaSensorPayload } from '@lib/types.js'
import { DateTime } from 'luxon'
import { getDevice } from '../../../src/config.js'

const maxGridReportAgeMs = 15 * 60 * 1000

export function lwtParser(deviceId: string): Parser {
  return async (payload: unknown) => {
    const deviceName = getDevice(deviceId)?.name
    const newStatus = String(payload).toLowerCase()
    const currStatus = await getDeviceStatus(deviceId)
    if (newStatus !== currStatus?.value) {
      await setDeviceStatus(deviceId, newStatus)
      if (newStatus === 'offline') {
        await setDevicePower(deviceId, 'off')
      }
      await sendNotification(
        `<b>${deviceName}</b> is ${
          newStatus === 'online' ? 'online 🟢' : 'offline 🔴'
        }`,
        'HTML'
      )
    }
  }
}

export function powerParser(deviceId: string): Parser {
  return async (payload: unknown) => {
    const device = getDevice(deviceId)

    if (!device) {
      return
    }

    const newStatus = String(payload).toLowerCase() as PowerStatus
    const currStatus = await getDevicePower(deviceId)
    const powerValue = payload as string
    if (newStatus !== currStatus?.value) {
      await setDevicePower(deviceId, newStatus)
      const srcUrl = device.url
      const srcStr = srcUrl
        ? `<a href="${srcUrl}">${device.name}</a>`
        : device.name
      await sendNotification(`${srcStr} reported: Power ${powerValue}`, 'HTML')
    }
  }
}

export function voltageParser(): Parser {
  return async (payload: unknown) => {
    const data = payload as TasmotaSensorPayload
    const voltage = data?.ENERGY?.Voltage ?? 0

    if (voltage === 0) {
      return
    }

    const {
      lowVoltage,
      powerGridVoltage,
      powerGridVoltageReportedAt,
      voltageMismatch,
    } = await getSystemStatus()

    await setSystemStatus('voltage', voltage)

    const gridReportAge =
      powerGridVoltageReportedAt === null
        ? Infinity
        : Date.now() - powerGridVoltageReportedAt
    if (
      powerGridVoltage &&
      gridReportAge >= 0 &&
      gridReportAge <= maxGridReportAgeMs
    ) {
      const voltageDiff = Math.abs(powerGridVoltage - voltage)
      if (voltageDiff >= 10 && !voltageMismatch) {
        sendNotification(
          `⚡ Voltage mismatch. Power Grid: ${powerGridVoltage}v. Main voltage: ${voltage}v`,
          'HTML'
        )
        await setSystemStatus('voltageMismatch', true)
      } else if (voltageDiff < 10 && voltageMismatch) {
        sendNotification(
          `⚡ Power Grid and main voltage are back to NORMAL: ${voltage}v`,
          'HTML'
        )
        await setSystemStatus('voltageMismatch', false)
      }
    } else if (voltageMismatch) {
      await setSystemStatus('voltageMismatch', false)
    }

    if (voltage <= 202 && !lowVoltage) {
      sendNotification(`⚡ Voltage is LOW (${voltage}v)`, 'HTML')
      await setSystemStatus('lowVoltage', true)
    } else if (voltage >= 208 && lowVoltage) {
      sendNotification(`⚡ Voltage is NORMAL (${voltage}v)`, 'HTML')
      await setSystemStatus('lowVoltage', false)
    }

    await automaticTemperatureHandler()
  }
}

export function temperatureSensorParser(deviceId: string): Parser {
  return async (payload: unknown) => {
    const data = payload as TasmotaSensorPayload
    const sensorData = data.SI7021 || data.AM2301 || data.DS18B20 || data.SHT4X
    const temp = sensorData?.Temperature ?? null
    const humidity = sensorData?.Humidity ?? null

    // avoid erratic temp reports, do not allow reports +-0.5 in less than 65 seconds
    if (temp !== null) {
      const prevTempEntry = await getDeviceKey(deviceId, 'temperature')
      if (prevTempEntry && prevTempEntry.value !== null) {
        const diff = Math.abs(
          DateTime.local()
            .diff(DateTime.fromMillis(prevTempEntry?.timestamp), 'seconds')
            .as('seconds')
        )
        if (Math.abs(temp - +prevTempEntry.value) >= 0.5 && diff < 65) {
          return
        }
      }
    }

    await setDeviceKey(deviceId, 'temperature', temp ? String(temp) : null)
    await setDeviceKey(deviceId, 'humidity', humidity ? String(humidity) : null)

    await automaticTemperatureHandler()
  }
}

export function automationEventParser(deviceId: string): Parser {
  return async (payload: unknown) => {
    const data = payload as string

    await sendNotification(
      `<b>${getDevice(deviceId)?.name}</b> reported event: <code>${data}</code>`,
      'HTML'
    )
  }
}
