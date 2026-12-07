// Test files run one at a time (--runInBand) in name order, with tests/logHygiene.test.js last: it
// reads the API's whole log after every other test has used its tokens, links and passwords.
const Sequencer = require('@jest/test-sequencer').default;

const isLast = (test) => test.path.endsWith('logHygiene.test.js');

class ContractSequencer extends Sequencer {
  sort(tests) {
    return [...tests].sort((a, b) => {
      if (isLast(a) !== isLast(b)) return isLast(a) ? 1 : -1;
      return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    });
  }
}

module.exports = ContractSequencer;
