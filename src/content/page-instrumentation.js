export function replacePageFunction(owner, name, createWrapper) {
  const original = owner?.[name];
  if (typeof original !== 'function') return () => {};
  const descriptor = Object.getOwnPropertyDescriptor(owner, name);
  const wrapper = createWrapper(original);
  owner[name] = wrapper;
  return () => {
    if (owner[name] !== wrapper) return;
    if (descriptor) Object.defineProperty(owner, name, descriptor);
    else delete owner[name];
  };
}
