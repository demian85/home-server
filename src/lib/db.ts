import { createClient } from 'redis'
import logger from './logger.js'
import { DateTime } from 'luxon'
import { getRedisClientOptions } from './redis-options.js'
import { errorDetails } from './log-error.js'

interface SystemStatus {
  voltage: number | null
  powerGridVoltage: number | null
  powerGridVoltageReportedAt: number | null
  lowVoltage: boolean
  voltageMismatch: boolean
  autoTemp: boolean
}

type SystemStatusStr = Record<keyof SystemStatus, string>

const redisOptions = getRedisClientOptions()
export const redisClient = createClient({
  ...redisOptions,
  // Reports arriving during an outage must not queue stale readings and heater decisions for recovery.
  disableOfflineQueue: true,
  socket: {
    ...redisOptions.socket,
    reconnectStrategy: () => 5000,
  },
})

redisClient.on('error', (err) => {
  logger.error(
    { error: errorDetails(err), ready: redisClient.isReady },
    'Redis connection error'
  )
})
redisClient.on('ready', () => logger.info('Redis ready'))
redisClient.on('reconnecting', () => logger.debug('Redis reconnecting'))

let redisConnection: Promise<unknown> | null = null

export async function connectRedis() {
  if (redisClient.isReady) {
    return
  }

  redisConnection ??= redisClient.connect().catch((err) => {
    redisConnection = null
    throw err
  })

  await redisConnection
}

export async function getDeviceStatus(deviceId: string) {
  return getDeviceKey(deviceId, 'status')
}

export async function setDeviceStatus(deviceId: string, status: string) {
  return setDeviceKey(deviceId, 'status', status)
}

export async function getDevicePower<T = 'off' | 'on'>(deviceId: string) {
  return getDeviceKey<T>(deviceId, 'power')
}

export async function setDevicePower(deviceId: string, status: 'off' | 'on') {
  return setDeviceKey(deviceId, 'power', status)
}

export async function getSystemStatus(): Promise<SystemStatus> {
  const data = (await redisClient.hGetAll(
    `home_server:__status`
  )) as unknown as SystemStatusStr
  return {
    voltage: data.voltage ? +data.voltage : null,
    powerGridVoltage: data.powerGridVoltage ? +data.powerGridVoltage : null,
    powerGridVoltageReportedAt: data.powerGridVoltageReportedAt
      ? Number(data.powerGridVoltageReportedAt)
      : null,
    lowVoltage: data.lowVoltage === 'true' ? true : false,
    voltageMismatch: data.voltageMismatch === 'true' ? true : false,
    autoTemp: data.autoTemp === 'false' ? false : true,
  } as SystemStatus
}

export async function setPowerGridVoltage(voltage: number, reportedAt: number) {
  await redisClient.hSet('home_server:__status', {
    powerGridVoltage: voltage,
    powerGridVoltageReportedAt: Number.isFinite(reportedAt) ? reportedAt : '',
  })
}

export async function setSystemStatus(
  key: Exclude<
    keyof SystemStatus,
    'powerGridVoltage' | 'powerGridVoltageReportedAt'
  >,
  value: string | number | boolean | null
) {
  await redisClient.hSet(
    `home_server:__status`,
    key,
    value === null ? '' : String(value)
  )
}

export async function setDeviceKey(
  deviceId: string,
  key: string,
  value: string | null
) {
  await redisClient.set(
    `home_server:${deviceId}:${key}`,
    JSON.stringify({ value, timestamp: DateTime.local().toMillis() })
  )
}

export async function getDeviceKey<T = string>(
  deviceId: string,
  key: string
): Promise<{ value: T; timestamp: number } | null> {
  const data = await redisClient.get(`home_server:${deviceId}:${key}`)
  return data ? (JSON.parse(data) as { value: T; timestamp: number }) : null
}
