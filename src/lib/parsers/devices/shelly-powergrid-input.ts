import { Parser, TasmotaSensorPayload } from '@lib/types.js'
import { setDeviceStatus, setPowerGridVoltage } from '@lib/db.js'
import { sendNotification } from '@lib/telegram/index.js'

const deviceId = 'shelly-powergrid-input'

const parsers: Record<string, Parser> = {
  [`tele/${deviceId}/LWT`]: async (payload: unknown) => {
    const newStatus = String(payload).toLowerCase()
    await setDeviceStatus(deviceId, newStatus)
    await sendNotification(
      `<b>⚡ PowerGrid Input</b> is ${
        newStatus === 'online' ? 'online 🟢' : 'offline 🔴'
      }`,
      'HTML'
    )
  },
  [`tele/${deviceId}/SENSOR`]: async (payload: unknown) => {
    const data = payload as TasmotaSensorPayload
    const powerGridVoltage = data?.ENERGY?.Voltage ?? 0

    if (powerGridVoltage === 0) {
      return
    }

    const reportedAt = data.Time ? Date.parse(data.Time) : Date.now()
    await setPowerGridVoltage(powerGridVoltage, reportedAt)
  },
}

export default parsers
