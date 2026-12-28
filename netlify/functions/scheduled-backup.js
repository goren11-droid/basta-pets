const { makeSnapshot } = require('./snapshot');
exports.handler = async () => {
  const res = await makeSnapshot();
  console.log('snapshot', JSON.stringify(res));
  return { statusCode: 200 };
};
