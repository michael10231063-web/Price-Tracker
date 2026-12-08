import { api } from './api.js';

export default {
  async scheduled(_event, env) {
    const url = new URL('https://pricewise.internal/api/maintenance/refresh');
    const request = new Request(url, { method: 'POST' });
    const response = await api(request, env, url);
    if (!response.ok) throw new Error('Pricewise scheduled check failed with HTTP ' + response.status);
    console.log('Pricewise scheduled check', await response.json());
  },
};
