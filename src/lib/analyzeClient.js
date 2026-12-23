// One analysis worker. A newer request replaces the running one instead of queueing behind it.
let worker = null
let pending = null
let sequence = 0

export class CancelledError extends Error {
  constructor() {
    super('Analysis cancelled')
    this.name = 'CancelledError'
  }
}

export function cancelAnalysis() {
  if (!pending) return
  worker?.terminate()
  worker = null
  pending.reject(new CancelledError())
  pending = null
}

export function runAnalysis(diff, context) {
  cancelAnalysis()
  return new Promise((resolve, reject) => {
    const id = ++sequence
    try {
      worker ??= new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' })
    } catch (error) {
      reject(new Error(`This browser could not start the analysis worker: ${error.message}`))
      return
    }
    pending = { reject }
    worker.onmessage = ({ data }) => {
      if (data.id !== id) return
      pending = null
      if (data.error) reject(new Error(data.error))
      else resolve(data)
    }
    worker.onerror = (event) => {
      pending = null
      worker?.terminate()
      worker = null
      reject(new Error(event.message || 'The analysis worker stopped unexpectedly'))
    }
    worker.postMessage({ id, diff, context })
  })
}
