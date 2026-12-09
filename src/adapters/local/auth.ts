import type { AppUser, Auth } from '../types'

const LOCAL_USER: AppUser = { id: 'local', email: 'local@demo', name: '本地用户' }

/** Local development has no login: everyone is the same member. */
export function createLocalAuth(): Auth {
  return {
    currentUser: async () => LOCAL_USER,
    signIn: async () => {},
    signOut: async () => {},
    isMember: async () => true,
    onChange: () => () => {},
  }
}
