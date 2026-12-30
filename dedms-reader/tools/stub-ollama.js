/* A stand-in for Ollama, for testing the service on a machine that has no model installed.
   It answers every scan with the same made-up fields. It cannot read anything.

     npm run stub                        (listens on port 11999)
     OLLAMA_URL=http://localhost:11999 READER_MODEL=stub-vision npm start */
import http from 'node:http';

const reply = { document_type: 'GC', student_name: 'Sample Student', usn: '1BM22CS041', department_code: 'CS', semester: 5, academic_year: '', title: '', legibility: 93 };

http.createServer((req, res) => {
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/api/version') return json(200, { version: 'stub' });
  if (req.url === '/api/tags') return json(200, { models: [{ name: 'stub-vision:latest', model: 'stub-vision:latest' }] });
  if (req.url !== '/api/chat') return json(404, { error: 'not found' });
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const request = JSON.parse(body);
    const images = request.messages.at(-1).images || [];
    if (!request.model.startsWith('stub-vision')) return json(404, { error: `model '${request.model}' not found` });
    if (!images.length || !request.format || request.stream !== false) return json(400, { error: 'expected images, a format schema and stream:false' });
    console.log(`[stub] ${images.length} image(s), ${Math.round(images.reduce((a, s) => a + s.length, 0) * 0.75 / 1024)} KB, prompt ${request.messages.at(-1).content.length} chars`);
    return json(200, { model: request.model, message: { role: 'assistant', content: JSON.stringify(reply) }, done: true });
  });
}).listen(11999, '127.0.0.1', () => console.log('Stand-in Ollama on http://localhost:11999 (model: stub-vision)'));
