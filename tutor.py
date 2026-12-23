"""Small, validated data contracts for grading and phrase practice."""
import chatgpt


def field(obj, name, limit=500):
    value = obj[name]
    if not isinstance(value,str) or not 0 < len(value.strip()) <= limit:
        raise ValueError(name)
    return value.strip()


def grade(data):
    exercise = {k:field(data,k) for k in ('prompt','reference','answer','target','mode')}
    if exercise['target'] not in ('English','Mandarin') or exercise['mode'] not in ('word','phrase','listening'):
        raise ValueError()
    result = chatgpt.ask(data['model'], """
Grade a translation into target. The reference is one possible translation. Accept equivalent
synonyms, natural paraphrases, simplified or traditional Chinese, and differences in punctuation.
For word mode accept any matching sense. For sentences check meaning, negation, time, quantity,
grammar and naturalness. Do not penalize optional subjects or articles where natural.
Return {"verdict":"alternative","explanation":"..."}.
Use alternative for fully correct answers, close for a small error, incorrect for a major error
or wrong language. In at most two short English sentences explain the specific choice or mistake,
include a corrected form if useful, and use tone-marked pinyin for any Chinese quoted.""",exercise)
    verdict = field(result,'verdict')
    if verdict not in ('alternative','close','incorrect'):
        raise ValueError()
    return dict(verdict=verdict,explanation=field(result,'explanation',800))


def generate(data):
    words = data['words']
    if not isinstance(words,list) or not 1 <= len(words) <= 10:
        raise ValueError()
    targets = [dict(word=field(w,'Mandarin',60),meaning=field(w,'Meaning',300),
                    original=field(w,'original',300)) for w in words]
    result = chatgpt.ask(data['model'], """
Create one NEW short, idiomatic everyday sentence for each target, in order. Include the exact
target word in its intended sense, change the scenario from the original, and use simple grammar
and familiar beginner vocabulary around it. Prefer other target words when natural.
Use simplified Chinese, accurate tone-marked pinyin and an idiomatic English translation.
Return {"sentences":[{"zh":"...","py":"...","en":"..."}]} with no numbering.""",targets)
    sentences = result['sentences']
    if not isinstance(sentences,list) or len(sentences)!=len(words):
        raise ValueError()
    output = []
    for target, item in zip(targets,sentences):
        sentence = {key:field(item,key,300) for key in ('zh','py','en')}
        if target['word'] not in sentence['zh'] or sentence['zh'] == target['original']:
            raise ValueError()
        output.append(sentence)
    return output
