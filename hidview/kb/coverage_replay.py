"""Replay paired observations against the scoped VIA read formats in the coverage KB."""


def via_reply(
    rule,
    fmt,
    request,
    reply,
    *,
    version,
    collection,
    sent_on,
    received_on,
    direction,
    report_id,
    outstanding,
    standard_handler,
    keyboard,
    encoder_map=False,
):
    req = rule["requires"]
    if (
        version != req["confirmedProtocolVersion"]
        or collection != (rule["usagePage"], req["usage"])
        or sent_on is None
        or sent_on != received_on
        or direction != fmt["direction"]
        or report_id != fmt["reportId"]
        or outstanding != 1
        or not standard_handler
        or not keyboard
        or (req.get("encoderMapEnabled") and not encoder_map)
    ):
        return None
    pattern = rule["pattern"]
    echo = fmt["echoRequestPrefixBytes"]
    if (
        len(request) != pattern["exactPayloadLength"]
        or len(reply) != fmt["exactPayloadLength"]
        or not request.startswith(bytes(pattern["bytes"]))
        or reply[:echo] != request[:echo]
    ):
        return None
    for field in pattern["fields"]:
        value = request[field["byteOffset"]]
        if value > field.get("max", 255) or (
            "allowed" in field and value not in field["allowed"]
        ):
            return None
    (field,) = fmt["fields"]
    offset = field["byteOffset"]
    if field["type"] == "bytes":
        return reply[offset : offset + request[field["lengthFromRequestOffset"]]]
    width = {"uint8": 1, "uint16be": 2, "uint32be": 4}[field["type"]]
    return int.from_bytes(reply[offset : offset + width], "big")
