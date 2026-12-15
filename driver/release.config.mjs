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

// A finder-only commit can fall between two driver releases, even when the
// workflow itself is path-filtered. Use the same history for the bump and notes.
function forDriverCommits(step) {
  return (options, context) => {
    const {cwd, commits, lastRelease, nextRelease} = context;
    const head = nextRelease?.gitHead || 'HEAD';
    const range = lastRelease.gitHead ? `${lastRelease.gitHead}..${head}` : head;
    const hashes = execFileSync('git', ['rev-list', range, '--', '.', '../README.md', '../LICENSE'], {
      cwd,
      encoding: 'utf8',
    });
    const included = new Set(hashes.trim().split('\n'));
    return step(options, {...context, commits: commits.filter(({hash}) => included.has(hash))});
  };
}

export default {
  ...config,
  plugins: config.plugins.map((plugin) => {
    const [name, options] = Array.isArray(plugin) ? plugin : [plugin];
    if (name === '@semantic-release/commit-analyzer') {
      return [{analyzeCommits: forDriverCommits(analyzeCommits)}, {...options, preset: 'conventionalcommits'}];
    }
    if (name === '@semantic-release/release-notes-generator') {
      return [{generateNotes: forDriverCommits(generateNotes)}, options];
    }
    // Published by CI from a staged, bundled package; the npm plugin only bumps the version.
    if (name === '@semantic-release/npm') {
      return [name, {...options, npmPublish: false}];
    }
    return plugin;
  }),
};
