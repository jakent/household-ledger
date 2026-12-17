/** Settings → Account: the lists and a hook per kind of write. Every write refreshes the account lists and shows its own refusal. */
import { startRegistration } from "@simplewebauthn/browser";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import { useAccountList } from "./hooks";
import { useGuarded } from "./writes";

function useAccountWrite<A, R>(fn: (arg: A) => Promise<R>, secret = false) {
  const qc = useQueryClient();
  // A write that returns something shown once (a token, a link) is not kept once it is dismissed or left.
  return useMutation({ mutationFn: fn, ...(secret ? { gcTime: 0 } : {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["account"] }) });
}

export function useDevices() {
  const { error, guard } = useGuarded();
  const signOut = useAccountWrite(api.account.signOutDevice);
  return { devices: useAccountList("devices", api.account.devices).data ?? [], error, signOut: guard((id: string) => signOut.mutateAsync(id)) };
}

export function usePasskeys() {
  const { error, guard } = useGuarded();
  const rename = useAccountWrite((a: { id: string; name: string }) => api.account.renamePasskey(a.id, a.name));
  const remove = useAccountWrite(api.account.removePasskey);
  const add = useAccountWrite(async (name: string) => {
    const optionsJSON = (await api.auth.registerOptions({ intent: "addPasskey" })) as Parameters<typeof startRegistration>[0]["optionsJSON"];
    return api.auth.registerVerify({ name, response: await startRegistration({ optionsJSON }) });
  });
  return {
    passkeys: useAccountList("passkeys", api.account.passkeys).data ?? [], error,
    rename: guard((id: string, name: string) => rename.mutateAsync({ id, name })),
    /** Resolves `signedOut` when removing it ended this session. */
    remove: guard((id: string) => remove.mutateAsync(id).then((r) => r.signedOut && location.reload())),
    add: guard((name: string) => add.mutateAsync(name)),
  };
}

export function useAgentTokens() {
  const { error, guard } = useGuarded();
  const create = useAccountWrite(api.account.createAgentToken, true);
  const revoke = useAccountWrite(api.account.revokeAgentToken);
  return {
    tokens: useAccountList("agent-tokens", api.account.agentTokens).data ?? [], error,
    /** The token just made, until `dismiss`. */
    created: create.data?.token ?? null,
    dismiss: () => create.reset(),
    create: guard((name: string) => create.mutateAsync(name)),
    revoke: guard((id: string) => revoke.mutateAsync(id)),
  };
}

export function useInvites() {
  const { error, guard } = useGuarded();
  const create = useAccountWrite(api.account.createInvite, true);
  const cancel = useAccountWrite(api.account.cancelInvite);
  return {
    invites: useAccountList("invites", api.account.invites).data ?? [], error,
    created: create.data?.link ?? null,
    dismiss: () => create.reset(),
    create: guard((body: { partyId: string; displayName: string }) => create.mutateAsync(body)),
    cancel: guard((id: string) => cancel.mutateAsync(id)),
  };
}

export function useRecoveryLinks() {
  const { error, guard } = useGuarded();
  const create = useAccountWrite(api.account.createRecoveryLink, true);
  const cancel = useAccountWrite(api.account.cancelRecoveryLink);
  return {
    links: useAccountList("recovery-links", api.account.recoveryLinks).data ?? [], error,
    created: create.data?.link ?? null,
    dismiss: () => create.reset(),
    create: guard((personId: string) => create.mutateAsync(personId)),
    cancel: guard((id: string) => cancel.mutateAsync(id)),
  };
}
