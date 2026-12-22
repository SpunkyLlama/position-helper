/* INVESTOR LENSES: the table you edit.

   Each lens is a set of rules the app checks your portfolio against. Lenses compare only: they never change your
   limits or targets, and they are not what these investors hold or would do.

   TO EDIT
     Change a number      edit min, max, n or of. The wording on screen follows the number.
     Turn a rule off      add  on: false,  to its line. The same works for a whole lens.
     Change the reason    edit why. It shows under the rule.
     Add a rule           copy a line. The checks the app knows, and the numbers each needs:
       holdings       min, max    how many stocks and funds you hold
       topShare       n, min      your n largest are at least min % of what you hold (cash left out)
       weightRange    min, max    every holding is between min % and max % of the portfolio
       cash           min         cash is at least min % of the portfolio
       heldYears      min         every holding was bought at least min years ago
       noMargin                   no margin loan
       fcf                        free cash flow after stock pay was positive over 12 months
       fcfSteady      min, of     ... and in at least min of the last of quarters
       grossMargin    max         no quarter fell more than max points below the company's own average
       opMargin       max         the same for operating margin
       shares         max         diluted share count rose no more than max % in a year
       interestCover  min         operating income is at least min times interest
       debtYears      max         debt less cash is at most max years of free cash flow
       priceFcf       max         market value is at most max times free cash flow
       belowHigh      min         the price is at least min % under its 1-year high
       turnover                   always unknown: the app does not record past trades
     The eight from fcf to priceFcf read company filings, so they leave funds such as SPY out. The panel says how much
     of what you hold was checked.

   "From the plan" means the number was in your design doc. "Draft" means Claude picked it, so check those first.
   After an edit, run: node tests/lenses.test.cjs */
window.LENSES = [
  {
    id: "buffett", name: "Buffett-style quality",
    about: "A few good businesses, bought to keep, with no borrowed money.",
    cannotSee: "Judgment of management and of what protects the business from competitors. Berkshire's own filings now reflect Greg Abel's choices (CEO since January 2026), not Buffett's.",
    rules: [
      { check: "holdings", min: 5, max: 15, why: "Few enough to know each one well." },                                          // From the plan
      { check: "topShare", n: 5, min: 60, why: "The most money goes to the best ideas." },                                      // From the plan
      { check: "heldYears", min: 3, why: "The return is meant to come from the business, not from trading." },                  // From the plan
      { check: "grossMargin", max: 5, why: "A steady gross margin suggests the company can hold its prices." },                 // Draft
      { check: "opMargin", max: 7, why: "Steady operating margins make future earnings easier to judge." },                     // Draft
      { check: "fcf", why: "Cash left for owners, with stock pay counted as a real cost." },                                    // From the plan
      { check: "shares", max: 0.5, why: "A flat or falling share count means your slice is not being diluted." },               // Draft: the plan says falling or flat
      { check: "interestCover", min: 5, why: "Profits cover the interest with room for a bad year." },                          // From the plan
      { check: "noMargin", why: "A loan can force a sale at the worst time." }                                                  // From the plan
    ]
  },
  {
    id: "ackman", name: "Ackman-style concentrated",
    about: "Eight to twelve sizeable positions in simple, predictable businesses.",
    cannotSee: "Activism, such as board seats and pressure on management, which an individual cannot do. Hedges such as credit or rate options do not appear in 13F filings.",
    rules: [
      { check: "holdings", min: 8, max: 12, why: "Concentrated, but not a single bet." },                                       // From the plan
      { check: "weightRange", min: 5, max: 20, why: "Each position is large enough to matter and small enough to survive." },   // From the plan
      { check: "fcfSteady", min: 11, of: 12, why: "Predictable means cash comes in nearly every quarter." },                    // Draft
      { check: "debtYears", max: 4, why: "A strong balance sheet could clear its debt from its own cash in a few years." },     // Draft
      { check: "turnover", why: "Few changes from one year to the next." }                                                // From the plan
    ]
  },
  {
    id: "burry", name: "Burry-style deep value",
    about: "Cheap, unpopular stocks, a short list, and cash kept ready.",
    cannotSee: "Short positions and puts, because the app is long-only, and whether a whole sector is out of favor. Scion deregistered in November 2025, so its last public holdings are as of September 30, 2025.",
    rules: [
      { check: "priceFcf", max: 15, why: "A low price for the cash the business produces." },                                   // Draft
      { check: "belowHigh", min: 25, why: "Well below its high, when others have given up on it." },                            // Draft
      { check: "holdings", min: 3, max: 15, why: "A short list of researched ideas." },                                         // Draft
      { check: "cash", min: 10, why: "Cash on hand to buy when prices fall." }                                                  // Draft
    ]
  }
];
