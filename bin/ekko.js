#!/usr/bin/env node
const { run } = require('../src/commands')

run(process.argv.slice(2)).then(result => {
  console.log(Array.isArray(result) ? JSON.stringify(result) : result)
}).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
