/** Provision a deployment account using a private standard-input password. */
import { isAbsolute } from 'node:path'
import { AccountStore } from './store.ts'

const MAX_INPUT_BYTES = 1026

/**
 * Create or reset a login account from bounded, non-interactive standard input.
 * @param args - absolute database path followed by the account name.
 * @returns completion after the salted hash has committed.
 */
export const provisionAccount = async (args: readonly string[]): Promise<void> => {
  const [databasePath, username] = args
  if (args.length !== 2 || databasePath === undefined || !isAbsolute(databasePath) || username === undefined) {
    throw new Error('Usage: provision.js /absolute/path/accounts.sqlite account-name; supply password on stdin')
  }
  if (process.stdin.isTTY) throw new Error('Supply the password through private stdin, with terminal echo disabled by the caller')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += bytes.length
    if (size > MAX_INPUT_BYTES) throw new Error('Password input is too long')
    chunks.push(bytes)
  }
  const input = Buffer.concat(chunks)
  const password = input.toString('utf8').replace(/\r?\n$/u, '')
  const store = AccountStore.open(databasePath)
  try {
    await store.provision(username, password)
  } finally {
    input.fill(0)
    for (const chunk of chunks) chunk.fill(0)
    store.close()
  }
}

void provisionAccount(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Account provisioning failed')
  process.exitCode = 1
})
