import Foundation
import FoundationModels

@Generable
struct Assessment: Codable {
    @Guide(description: "Choose recommend for a clear task, length for a clear Guide draft without effort choices, clarify for an important missing decision, or none for incomplete text.", .anyOf(["recommend", "clarify", "none", "length"]))
    var kind: String
    @Guide(description: "What would help the user next, independent of effort.", .anyOf(["discuss", "inspect", "execute"]))
    var interaction: String
    @Guide(description: "Up to three short observable task characteristics.")
    var factors: [String]
    @Guide(description: "The intended outcome in one short sentence.")
    var purpose: String
    @Guide(description: "The work required in one short sentence.")
    var work: String
    @Guide(description: "One supported effort for modelId, or a value from allowedEfforts when modelId is empty. Empty for length, clarify or none.")
    var effort: String
    @Guide(description: "The exact ID of the chosen model for a recommendation with candidateModels, including when keeping the selected model. Otherwise empty.")
    var modelId: String
    @Guide(description: "Why the recommendation fits the work in one short sentence.")
    var reason: String
    @Guide(description: "One focused question for clarify, otherwise empty.")
    var question: String
    @Guide(description: "Response length for Guide recommendations. Empty for Work, clarify or none.", .anyOf(["", "concise", "balanced", "detailed"]))
    var responseLength: String
}

@main
struct AppleAssessment {
    static func main() async {
        let model = SystemLanguageModel.default
        switch model.availability {
        case .available: break
        case .unavailable(.appleIntelligenceNotEnabled):
            print("disabled")
            return
        case .unavailable(.modelNotReady):
            print("downloading")
            return
        default:
            print("unavailable")
            return
        }
        if CommandLine.arguments.contains("--check") {
            print("available")
            return
        }
        guard let instructions = readLine(), let prompt = readLine() else { return }
        do {
            let session = LanguageModelSession(model: model, instructions: instructions)
            if CommandLine.arguments.contains("--brief") {
                let response = try await session.respond(to: prompt)
                FileHandle.standardOutput.write(try JSONEncoder().encode(response.content))
                return
            }
            if CommandLine.arguments.contains("--mode") {
                let response = try await session.respond(
                    to: prompt, generating: ModeSuggestion.self,
                    options: GenerationOptions(samplingMode: .greedy)
                )
                FileHandle.standardOutput.write(try JSONEncoder().encode(response.content))
                return
            }
            let response = try await session.respond(
                to: prompt, generating: Assessment.self,
                options: GenerationOptions(samplingMode: .greedy)
            )
            FileHandle.standardOutput.write(try JSONEncoder().encode(response.content))
        } catch LanguageModelSession.GenerationError.exceededContextWindowSize {
            print("context")
        } catch {
            print("failed")
        }
    }
}

@Generable
struct ModeSuggestion: Codable {
    @Guide(description: "In one short sentence, describe the outcome the user requests or the ambiguity that prevents choosing one.")
    var reason: String
    @Guide(description: "Use guide for a reply, work for execution, and unclear if the outcome is incomplete or ambiguous.")
    var mode: String
}
