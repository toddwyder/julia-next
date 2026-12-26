// Made-up answers for looking at the test page on a laptop. It is not an AI: it
// splits off a leading number and gets some lines wrong on purpose, so that the
// red flags show.
export async function demoModel(prompt) {
  const lines = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
  return {
    ingredients: lines.filter(({ index }) => index !== 7).map(({ index, line }) => {
      const found = line.match(/^(\d+)\s+(?:(cup|tbsp|tsp|tablespoon|teaspoon)s?\.?\s+)?(.*)$/i);
      return {
        index,
        quantity: found ? Number(found[1]) : index === 3 ? 99 : null,
        unit: found?.[2]?.toLowerCase() ?? null,
        name: (found ? found[3] : line).split(',')[0].toLowerCase(),
        notes: line.includes(',') ? line.slice(line.indexOf(',') + 1).trim() : null,
      };
    }),
  };
}
