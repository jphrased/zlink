// expo-sharing: records what would have been shared.
const shared = [];
module.exports = { shareAsync: async (uri, opts) => { shared.push({ uri, opts }); }, isAvailableAsync: async () => true, __shared: shared };
