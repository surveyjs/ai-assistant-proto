// A survey with the cases the AI flows need: ambiguous names (income / householdIncome), choices,
// dates, a dynamic panel, a matrix and a calculated value.
export const sampleSurvey = {
  title: "Household survey",
  pages: [
    {
      name: "about",
      title: "About you",
      elements: [
        { type: "text", name: "birthdate", title: "Date of birth", inputType: "date" },
        { type: "text", name: "age", title: "Your age", inputType: "number" },
        {
          type: "dropdown", name: "country", title: "Country of residence",
          choices: [
            { value: "us", text: "United States" }, { value: "de", text: "Germany" }, { value: "fr", text: "France" },
            { value: "it", text: "Italy" }, { value: "es", text: "Spain" }, { value: "other", text: "Other" },
          ],
        },
        {
          type: "radiogroup", name: "employment", title: "Employment status",
          choices: [
            { value: "employed", text: "Employed" }, { value: "self", text: "Self-employed" },
            { value: "student", text: "Student" }, { value: "retired", text: "Retired" }, { value: "none", text: "Not employed" },
          ],
        },
        { type: "text", name: "income", title: "Your annual income", inputType: "number" },
        { type: "text", name: "householdIncome", title: "Total household income", inputType: "number" },
        { type: "boolean", name: "hasKids", title: "Do you have children?" },
      ],
    },
    {
      name: "household",
      title: "Household",
      elements: [
        {
          type: "paneldynamic", name: "kids", title: "Children", panelCount: 1,
          templateElements: [
            { type: "text", name: "kidName", title: "Name" },
            { type: "text", name: "kidAge", title: "Age", inputType: "number" },
            { type: "checkbox", name: "kidActivities", title: "Activities", choices: ["Sports", "Music", "Art", "None"] },
          ],
        },
        {
          type: "matrixdynamic", name: "expenses", title: "Monthly expenses", rowCount: 2,
          columns: [
            { name: "category", cellType: "dropdown", choices: ["Rent", "Food", "Transport", "Other"] },
            { name: "amount", cellType: "text", inputType: "number" },
          ],
        },
        { type: "checkbox", name: "pets", title: "Which pets do you have?", choices: ["Dog", "Cat", "Fish", "None"] },
        { type: "comment", name: "petDetails", title: "Tell us about your pets" },
        { type: "expression", name: "totalExpenses", title: "Total monthly expenses" },
        { type: "comment", name: "comments", title: "Anything else?" },
      ],
    },
  ],
  calculatedValues: [{ name: "isAdult", expression: "{age} >= 18" }],
};
