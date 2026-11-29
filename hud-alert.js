const grantPattern = /^[a-f0-9-]{36}$/;
const maxUnread = 999;
const settleDelay = 200;
const retryDelay = 1_000;

export function createHudAlert() {
  let binding;
  let unread = 0;

  function queue(target, delay = settleDelay) {
    if (target !== binding || target.sending || target.timer || target.sent === unread) return;
    target.timer = setTimeout(() => {
      target.timer = undefined;
      void send(target);
    }, delay);
  }

  async function send(target) {
    if (target !== binding || target.sent === unread) return;
    const count = unread;
    target.sending = true;
    try {
      await target.service.set(`grants/${target.grant}/unread`, count);
      target.sent = count;
      target.retries = 0;
    } catch (error) {
      target.sending = false;
      if (target !== binding) return;
      if (count !== unread) queue(target);
      else if (!/permission.denied/i.test(error?.code ?? '') && ++target.retries <= 2) queue(target, retryDelay);
      return;
    }
    target.sending = false;
    queue(target);
  }

  function disconnect() {
    clearTimeout(binding?.timer);
    binding = undefined;
  }

  return {
    connect(service, grant) {
      if (binding && binding.service === service && binding.grant === grant) return;
      disconnect();
      if (!service || !grantPattern.test(grant)) return;
      binding = { service, grant, retries: 0 };
      queue(binding, 0);
    },
    setUnread(count) {
      const next = Number.isFinite(count) ? Math.max(0, Math.min(maxUnread, Math.trunc(count))) : 0;
      if (next === unread) return;
      unread = next;
      if (!binding) return;
      binding.retries = 0;
      queue(binding);
    },
    disconnect,
  };
}
