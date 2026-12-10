// The suite never calls the network. Any attempt fails loudly.
class Anthropic { constructor() { throw new Error('Anthropic client must not be created in tests'); } }
module.exports = Anthropic; module.exports.default = Anthropic;
