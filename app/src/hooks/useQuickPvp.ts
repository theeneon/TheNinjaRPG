import { useEffect, useRef } from "react";
import { api } from "@/app/_trpc/client";
import { useNavigationRouter } from "@/hooks/navigation";
import { showMutationToast } from "@/libs/toast";
import { useUserDataSelector } from "@/utils/UserContext";

/** Reconcile a confirmed entry or exit with the profile captured before the action. */
export const useQuickQueueAction = (action: "join" | "leave") => {
  const utils = api.useUtils();
  const { prepareUserUpdate, updateUser } = useUserDataSelector((u) => u.userId);
  return api.quickPvp[action].useMutation({
    onMutate: prepareUserUpdate,
    onSuccess: (data, _input, revision) => {
      showMutationToast(data, { hideSuccess: true });
      if (data.success || data.userRecovery) void updateUser(data, { revision });
    },
    onSettled: async (data) => {
      await Promise.all([
        utils.quickPvp.status.invalidate(),
        utils.raids.getQueuedActivity.invalidate(),
        !data || (action === "leave" && !data.success)
          ? utils.profile.getUser.invalidate()
          : undefined,
      ]);
    },
  });
};

/** The global queue notice keeps matchmaking active away from the Arena. */
export const useQuickMatch = () => {
  const utils = api.useUtils();
  const router = useNavigationRouter();
  const pending = useRef(false);
  const { mutate, data, error } = api.quickPvp.match.useMutation({
    meta: { handlesTransportError: true },
    onSettled: () => {
      pending.current = false;
    },
    onSuccess: async (result) => {
      if (result.inQueue) return;
      await Promise.all([
        utils.quickPvp.status.invalidate(),
        utils.profile.getUser.invalidate(),
        utils.raids.getQueuedActivity.invalidate(),
      ]);
      if (result.battleId) router.push("/combat");
    },
  });
  useEffect(() => {
    const interval = setInterval(() => {
      if (!pending.current) {
        pending.current = true;
        mutate();
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [mutate]);
  return error ? "Could not check for matches. Retrying…" : data?.message;
};

export const useQuickPvpSwitch = () => {
  const utils = api.useUtils();
  return api.quickPvp.setEnabled.useMutation({
    onSuccess: (data) => {
      showMutationToast(data);
    },
    onSettled: () => utils.quickPvp.status.invalidate(),
  });
};
