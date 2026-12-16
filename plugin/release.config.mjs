import {execFileSync} from 'node:child_process';

import releaseConfig from '@appium/semantic-release-config';
import {analyzeCommits} from '@semantic-release/commit-analyzer';
import {generateNotes} from '@semantic-release/release-notes-generator';

const config = releaseConfig({
  branches: ['main'],
  commitAnalyzerReleaseRules: [
    {breaking: true, release: 'major'},
    {type: 'chore', release: 'patch'},
  ],
});

// The repository also holds the driver and the finders: only plugin commits count for the bump and the notes.
function forPluginCommits(step) {
  return (options, context) => {
    const {cwd, commits, lastRelease, nextRelease} = context;
    const head = nextRelease?.gitHead || 'HEAD';
    const range = lastRelease.gitHead ? `${lastRelease.gitHead}..${head}` : head;
    const hashes = execFileSync('git', ['rev-list', range, '--', '.'], {cwd, encoding: 'utf8'});
    const included = new Set(hashes.trim().split('\n'));
    return step(options, {...context, commits: commits.filter(({hash}) => included.has(hash))});
  };
}

export default {
  ...config,
  // The driver's tags are `v<version>`.
  tagFormat: 'plugin-v${version}',
  plugins: config.plugins.map((plugin) => {
    const [name, options] = Array.isArray(plugin) ? plugin : [plugin];
    if (name === '@semantic-release/commit-analyzer') {
      return [{analyzeCommits: forPluginCommits(analyzeCommits)}, {...options, preset: 'conventionalcommits'}];
    }
    if (name === '@semantic-release/release-notes-generator') {
      return [{generateNotes: forPluginCommits(generateNotes)}, options];
    }
    // Published by CI from a staged package; the npm plugin only bumps the version.
    if (name === '@semantic-release/npm') {
      return [name, {...options, npmPublish: false}];
    }
    return plugin;
  }),
};
