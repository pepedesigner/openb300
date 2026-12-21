import { randomBytes } from 'node:crypto';

export function createMockProvider() {
  return {
    async provision({ instance, regionCode }) {
      const token = randomBytes(12).toString('hex');
      return {
        externalId: `node-${regionCode}-${instance.id}-${token.slice(0, 6)}`,
        sshHost: `ssh.${regionCode}.openb300.net`,
        sshPort: 20000 + (instance.id % 20000),
        sshUser: 'root',
        jupyterUrl: `https://${regionCode}.openb300.net/jupyter/?token=${token}`,
      };
    },
    async start() {
      return true;
    },
    async stop() {
      return true;
    },
    async terminate() {
      return true;
    },
  };
}
