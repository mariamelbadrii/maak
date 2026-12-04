'use strict';
// Vercel serverless entry point. Every request that is not a static file in public/
// (the landing page, /api/*, /db) is routed here by vercel.json.
// The database connection and the Express app are created once per warm instance.
const { getApp } = require('../server');

module.exports = async (req, res) => {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: `Server could not start: ${e.message}` }));
  }
};
