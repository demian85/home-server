const sendNotification = jest.fn()
const automaticTemperatureHandler = jest.fn()
const status = {}
const redis = {
  on: jest.fn(),
  hGetAll: async () => ({ ...status }),
  hSet: async (_, fields, value) =>
    Object.assign(
      status,
      typeof fields === 'string' ? { [fields]: value } : fields
    ),
}
jest.doMock('redis', () => ({ createClient: () => redis }))
jest.doMock('../src/lib/logger.js', () => ({}), { virtual: true })
jest.doMock('../src/lib/log-error.js', () => ({}), { virtual: true })
jest.doMock(
  '../src/lib/redis-options.js',
  () => ({ getRedisClientOptions: () => ({}) }),
  { virtual: true }
)
jest.doMock('@lib/db.js', () => require('../src/lib/db.ts'), { virtual: true })
jest.doMock('@lib/actions.js', () => ({ automaticTemperatureHandler }), {
  virtual: true,
})
jest.doMock('@lib/telegram/index.js', () => ({ sendNotification }), {
  virtual: true,
})
jest.doMock('../src/config.js', () => ({}), { virtual: true })

const grid = require('../src/lib/parsers/devices/shelly-powergrid-input.ts')
  .default['tele/shelly-powergrid-input/SENSOR']
const main = require('../src/lib/parsers/common.ts').voltageParser()
const reportedAt = '2026-12-07T12:00:00Z'
const cutoff = Date.parse(reportedAt) + 15 * 60 * 1000

beforeEach(() => {
  for (const key of Object.keys(status)) delete status[key]
  jest.clearAllMocks()
  jest.useFakeTimers().setSystemTime(cutoff)
})
afterEach(() => jest.useRealTimers())

test('a mismatch expires silently after 15 minutes and can alert again on fresh data', async () => {
  await grid({ Time: reportedAt, ENERGY: { Voltage: 240 } })
  await main({ ENERGY: { Voltage: 220 } })
  expect(status.voltageMismatch).toBe('true')
  expect(sendNotification).toHaveBeenCalledTimes(1)

  jest.setSystemTime(cutoff + 1)
  await main({ ENERGY: { Voltage: 240 } })
  expect(status.voltageMismatch).toBe('false')
  expect(sendNotification).toHaveBeenCalledTimes(1)
  await main({ ENERGY: { Voltage: 220 } })
  expect(sendNotification).toHaveBeenCalledTimes(1)

  await grid({ Time: new Date().toISOString(), ENERGY: { Voltage: 240 } })
  await main({ ENERGY: { Voltage: 220 } })
  await main({ ENERGY: { Voltage: 240 } })
  expect(sendNotification).toHaveBeenCalledTimes(3)
  expect(status.voltageMismatch).toBe('false')
})

test('a legacy grid reading still allows low-voltage protection and heating control', async () => {
  status.powerGridVoltage = '240'
  await main({ ENERGY: { Voltage: 200 } })
  expect(status.voltageMismatch).toBeUndefined()
  expect(status.lowVoltage).toBe('true')
  expect(sendNotification).toHaveBeenCalledTimes(1)
  expect(automaticTemperatureHandler).toHaveBeenCalled()
})
