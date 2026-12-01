// SPDX-License-Identifier: MIT
pragma solidity 0.8.31;

/// @title ArchTrace educational project: version-bound design and inspection records.
/// @notice One deployment is one project. The four organizations use distinct accounts.
/// @dev This prototype verifies commitments and workflow, not physical truth or legal approval.
contract ArchTrace {
    uint8 public constant DESIGNER = 1;
    uint8 public constant OWNER = 2;
    uint8 public constant SUPERVISOR = 4;
    uint8 public constant CONTRACTOR = 8;
    enum Status { Missing, Pending, Rejected, Published }
    struct Component { uint32 revision; bytes32 contentHash; }
    struct Change {
        bytes32 scope; uint32 baseRevision; bytes32 contentHash; bytes32 diffHash;
        uint8 risk; uint8 required; uint8 approvals; Status status;
    }
    struct Evidence {
        bytes32 scope; uint32 revision; bytes32 evidenceHash;
        bool inspected; bool accepted;
    }
    mapping(address => uint8) public role;
    mapping(bytes32 => Component) public components;
    mapping(uint256 => Change) public changes;
    mapping(uint256 => Evidence) public evidence;
    mapping(bytes32 => bool) public disputed;
    mapping(bytes32 => uint8) public resolutionVotes;
    mapping(bytes32 => uint256) public latestEvidence;
    uint256 public changeCount;
    uint256 public evidenceCount;
    error Forbidden(); error InvalidInput(); error WrongState();
    error StaleRevision(); error DuplicateApproval(); error MissingApproval();
    error Frozen(); error NotLatestEvidence();
    event Proposed(uint256 indexed id, bytes32 indexed scope, uint32 baseRevision, bytes32 contentHash, bytes32 diffHash, uint8 required);
    event Approved(uint256 indexed id, address indexed actor, uint8 approvals);
    event Rejected(uint256 indexed id, address indexed actor);
    event Published(uint256 indexed id, bytes32 indexed scope, uint32 revision);
    event Submitted(uint256 indexed id, bytes32 indexed scope, uint32 revision, bytes32 evidenceHash);
    event Inspected(uint256 indexed id, address indexed actor);
    event Accepted(uint256 indexed id, address indexed actor);
    event Disputed(bytes32 indexed scope, bytes32 reasonHash, address indexed actor);
    event ResolutionVoted(bytes32 indexed scope, address indexed actor, uint8 votes);
    event Resolved(bytes32 indexed scope);

    constructor(address designer, address owner, address supervisor, address contractor) {
        address[4] memory actors = [designer, owner, supervisor, contractor];
        for (uint256 i; i < 4; ++i) {
            if (actors[i] == address(0) || role[actors[i]] != 0) revert InvalidInput();
            role[actors[i]] = uint8(1 << i);
        }
    }
    /// @notice Risk bit 1: drainage/technical review; bit 2: planting substitution.
    /// @dev The proposer declares risk; classification correctness needs independent review offchain.
    function requiredRoles(uint8 risk) public pure returns (uint8 mask) {
        if (risk > 3) revert InvalidInput();
        mask = DESIGNER | OWNER;
        if (risk & 1 != 0) mask |= SUPERVISOR;
        if (risk & 2 != 0) mask |= SUPERVISOR | CONTRACTOR;
    }
    /// @notice Create a new immutable proposal from a specific component revision.
    function propose(bytes32 scope, uint32 baseRevision, bytes32 contentHash, bytes32 diffHash, uint8 risk) external returns (uint256 id) {
        if (role[msg.sender] != DESIGNER) revert Forbidden();
        if (scope == bytes32(0) || contentHash == bytes32(0) || diffHash == bytes32(0)) revert InvalidInput();
        if (disputed[scope]) revert Frozen();
        if (components[scope].revision != baseRevision) revert StaleRevision();
        id = ++changeCount;
        changes[id] = Change(scope, baseRevision, contentHash, diffHash, risk, requiredRoles(risk), 0, Status.Pending);
        emit Proposed(id, scope, baseRevision, contentHash, diffHash, changes[id].required);
    }
    function _pending(uint256 id) internal view returns (Change storage c) {
        c = changes[id];
        if (c.status != Status.Pending) revert WrongState();
        if (disputed[c.scope]) revert Frozen();
        if (components[c.scope].revision != c.baseRevision) revert StaleRevision();
    }
    /// @notice A role approves this proposal's immutable hashes, never an editable file link.
    function approve(uint256 id) external {
        Change storage c = _pending(id);
        uint8 r = role[msg.sender];
        if (r == 0 || (c.required & r) == 0) revert Forbidden();
        if ((c.approvals & r) != 0) revert DuplicateApproval();
        c.approvals |= r;
        emit Approved(id, msg.sender, c.approvals);
    }
    function reject(uint256 id) external {
        Change storage c = _pending(id);
        if ((c.required & role[msg.sender]) == 0) revert Forbidden();
        c.status = Status.Rejected;
        emit Rejected(id, msg.sender);
    }
    function publish(uint256 id) external {
        if (role[msg.sender] != OWNER) revert Forbidden();
        Change storage c = _pending(id);
        if ((c.approvals & c.required) != c.required) revert MissingApproval();
        c.status = Status.Published;
        Component storage component = components[c.scope];
        component.revision++;
        component.contentHash = c.contentHash;
        // Older evidence stays in history; revision checks make it ineligible for current acceptance.
        emit Published(id, c.scope, component.revision);
    }
    function submitEvidence(bytes32 scope, uint32 revision, bytes32 evidenceHash) external returns (uint256 id) {
        if (role[msg.sender] != CONTRACTOR) revert Forbidden();
        if (disputed[scope]) revert Frozen();
        if (revision == 0 || revision != components[scope].revision) revert StaleRevision();
        if (evidenceHash == bytes32(0)) revert InvalidInput();
        id = ++evidenceCount;
        evidence[id] = Evidence(scope, revision, evidenceHash, false, false);
        latestEvidence[scope] = id;
        emit Submitted(id, scope, revision, evidenceHash);
    }
    function _current(uint256 id) internal view returns (Evidence storage e) {
        e = evidence[id];
        if (e.revision == 0) revert WrongState();
        if (disputed[e.scope]) revert Frozen();
        if (e.revision != components[e.scope].revision) revert StaleRevision();
        if (latestEvidence[e.scope] != id) revert NotLatestEvidence();
    }
    function inspect(uint256 id) external {
        if (role[msg.sender] != SUPERVISOR) revert Forbidden();
        Evidence storage e = _current(id);
        if (e.inspected) revert WrongState();
        e.inspected = true;
        emit Inspected(id, msg.sender);
    }
    function accept(uint256 id) external {
        if (role[msg.sender] != OWNER) revert Forbidden();
        Evidence storage e = _current(id);
        if (!e.inspected || e.accepted) revert WrongState();
        e.accepted = true;
        emit Accepted(id, msg.sender);
    }
    function raiseDispute(bytes32 scope, bytes32 reasonHash) external {
        uint8 r = role[msg.sender];
        if (r != OWNER && r != SUPERVISOR) revert Forbidden();
        if (components[scope].revision == 0 || reasonHash == bytes32(0)) revert InvalidInput();
        if (disputed[scope]) revert WrongState();
        disputed[scope] = true;
        resolutionVotes[scope] = 0;
        emit Disputed(scope, reasonHash, msg.sender);
    }
    /// @notice Both owner and supervisor must resolve; then a fresh inspection is required.
    function resolveDispute(bytes32 scope) external {
        uint8 r = role[msg.sender];
        if (r != OWNER && r != SUPERVISOR) revert Forbidden();
        if (!disputed[scope]) revert WrongState();
        if ((resolutionVotes[scope] & r) != 0) revert DuplicateApproval();
        resolutionVotes[scope] |= r;
        emit ResolutionVoted(scope, msg.sender, resolutionVotes[scope]);
        if (resolutionVotes[scope] == (OWNER | SUPERVISOR)) {
            disputed[scope] = false;
            uint256 id = latestEvidence[scope];
            if (id != 0) { evidence[id].inspected = false; evidence[id].accepted = false; }
            emit Resolved(scope);
        }
    }
}

