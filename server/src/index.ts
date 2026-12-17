// Must stay the first import: populates process.env before other modules load.
import './lib/env.js'

import { createApp } from './app.js'
import { uploadsDir } from './lib/paths.js'
import { prisma } from './lib/prisma.js'
import { startBamBuddySync, stopBamBuddySync } from './routes/bambuddy.js'
import { startAutoHourTracking, stopAutoHourTracking } from './jobs/autoHourTracking.js'
import { startClaimExpiry, stopClaimExpiry } from './jobs/claimExpiry.js'
import { startUptimeMonitoring, stopUptimeMonitoring } from './jobs/uptimeMonitoring.js'
import { startUpdateCheck, stopUpdateCheck } from './jobs/updateCheck.js'
import { startFleetReport, stopFleetReport } from './jobs/fleetReport.js'

const { httpServer, io } = createApp()

console.log('Serving uploads from:', uploadsDir)

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason)
})

const PORT = process.env.PORT || 3001

httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`)

  // Start background jobs
  startAutoHourTracking()
  startClaimExpiry(io)
  startUptimeMonitoring(io)
  startBamBuddySync()
  startUpdateCheck()
  startFleetReport()
})

// Graceful shutdown (systemd stop / Ctrl-C): stop timers, close sockets and the
// HTTP listener, then disconnect from the database.
let shuttingDown = false
function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`${signal} received, shutting down...`)

  stopAutoHourTracking()
  stopClaimExpiry()
  stopUptimeMonitoring()
  stopBamBuddySync()
  stopUpdateCheck()
  stopFleetReport()

  // io.close() also closes the underlying HTTP server
  io.close(() => {
    prisma.$disconnect().finally(() => process.exit(0))
  })
  // Never hang on a stuck connection
  setTimeout(() => process.exit(0), 5000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

export { io }
