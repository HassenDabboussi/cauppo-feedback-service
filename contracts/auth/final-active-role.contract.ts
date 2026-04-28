export type FeedbackFinalActiveRoleRetiredSurface =
  | 'complement-token'
  | 'selected-role-in-bearer'

export const FEEDBACK_FINAL_ACTIVE_ROLE_REQUIRED_HEADERS = {
  authorization: 'authorization',
  activeRole: 'x-cauppo-active-role',
} as const

export const FEEDBACK_FINAL_ACTIVE_ROLE_RETIRED_SURFACES = [
  'complement-token',
  'selected-role-in-bearer',
] as const satisfies readonly FeedbackFinalActiveRoleRetiredSurface[]

export type FeedbackFinalActiveRole =
  | 'CUSTOMER'
  | 'WAITER'
  | 'CHEF'
  | 'CASHIER'
  | 'MANAGER'
  | 'OWNER'

export type FeedbackFinalActiveRoleContextType =
  | 'RESTAURANT'
  | 'ORGANIZATION'

export interface FeedbackFinalActiveRoleProtectedRouteRequest {
  headers: {
    authorization: string
    'x-cauppo-active-role': string
  }
}

export interface FeedbackFinalActiveRoleResolvedContext {
  sub: string
  roleId: string
  role: FeedbackFinalActiveRole
  contextId: string | null
  contextType: FeedbackFinalActiveRoleContextType | null
  contextName: string | null
  activeRoleSessionRef: string
}

export const FEEDBACK_FINAL_ACTIVE_ROLE_NOTES = [
  'Protected feedback routes accept only the approved bearer plus X-Cauppo-Active-Role carrier.',
  'Selected-role bearer metadata is retired runtime history and must not restore role context on protected feedback routes.',
  'Complement-token assumptions are retired from the normal feedback-service auth contract.',
  'Role and context authority resolve only through user-service active-role introspection after bearer verification succeeds.',
].join(' ')