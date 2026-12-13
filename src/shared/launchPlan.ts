import type { AccountListResult, LaunchTarget } from './contracts'

export function targetsForClient(accounts: AccountListResult, clientId: string): LaunchTarget[] {
	const plan = accounts.plans?.find((item) => item.clientId === clientId)
	if (plan) return plan.targets
	return accounts.selectedAccountId ? [{ accountId: accounts.selectedAccountId }] : []
}

export function targetLabel(accounts: AccountListResult, target: LaunchTarget) {
	const account = accounts.accounts.find((item) => item.id === target.accountId)
	return (
		account?.sirus?.characters.find((item) => item.id === target.characterId)?.name ??
		account?.login ??
		''
	)
}
