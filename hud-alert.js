const grantPattern = /^[a-f0-9-]{36}$/;
const maxUnread = 999;
const settleDelay = 200;
const retryDelay = 1_000;
const maxRetryDelay = 15_000;

export function createHudAlert() {
  let binding;
  let unread = 0;

  function queue(target, delay = unread === 0 ? 0 : settleDelay) {
    if (target !== binding || target.sending || target.timer || target.sent === unread) return;
    if (delay === 0) {
      void send(target);
      return;
    }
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
      target.sent = undefined;
      if (count !== unread) queue(target);
      else if (!/permission.denied/i.test(error?.code ?? '')) {
        target.retries = Math.min(target.retries + 1, 5);
        queue(target, Math.min(maxRetryDelay, retryDelay * 2 ** (target.retries - 1)));
      }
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
      if (next === 0 || binding.retries > 0) {
        clearTimeout(binding.timer);
        binding.timer = undefined;
      }
      binding.retries = 0;
      queue(binding);
    },
    disconnect,
  };
}
