# Anagrams

My favorite word-stealing tile game to play with 2 to 6 friends, in the browser. Empty seats can be filled with bots.

Play at https://anagrams-public.vercel.app or locally:

    npm install
    npm start         # http://localhost:3000
    npm run wifi      # let others on the same Wi-Fi join
    npm test

Needs Node 20 or newer.

## Hosting

`npm run deploy` runs the tests and publishes to Vercel. Rooms are kept in Redis, so set `REDIS_URL` there.
Without it, `npm start` keeps rooms in memory.

## Words

A word counts if it is in the Scrabble list and at least 70% of people know it. The cutoff is `KNOWN_BY` in `src/dictionary.js`.

- `data/NWL2023.txt`: the NASPA Word List, 2023 edition, © NASPA, taken from [scrabblewords](https://github.com/scrabblewords/scrabblewords). All rights belong to NASPA.
- `data/common-words.txt`: the everyday words Easy and Medium bots stick to, from [SCOWL](http://wordlist.aspell.net/) ([copyright](data/common-words-copyright.txt)).
- `data/word-survey.txt`: the percentage of people who know each word, from [Word prevalence norms for 62,000 English lemmas](https://doi.org/10.3758/s13428-018-1077-9) by Brysbaert, Mandera, McCormick and Keuleers. Cut down to Scrabble words and rounded down; [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), so noncommercial use only.
- `data/word-fixes.txt`: words the survey missed or got wrong. Add a line to allow a word, or put `-` in front to refuse it.
- `data/root-exceptions.json`: corrections to same-root rulings.

## License

The code is [MIT](LICENSE). The word lists in `data/` keep their own terms, listed above.
